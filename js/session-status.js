/**
 * Portal Karyawan - Status Kehadiran Per Sesi
 *
 * Dulu Rekap Absensi (admin) & Riwayat Absensi (karyawan) sama-sama punya
 * 1 kolom "Status" per HARI (Hadir / Hadir (Terlambat) / dst). Sekarang
 * kolom itu dihapus, digantikan status per SESI (Masuk/Istirahat/Kembali/
 * Pulang) - "Hadir Tepat Waktu" kalau jam absennya <= jam target sesi itu
 * di jadwal, "Hadir Terlambat" kalau lewat dari itu.
 *
 * File ini SENGAJA dipisah supaya admin-reports.js (Rekap Absensi admin)
 * dan absensi.js (Riwayat Absensi karyawan) pakai logika & sumber jadwal
 * yang PERSIS SAMA - tidak ada 2 cara hitung yang bisa beda hasil.
 *
 * Konfigurasi jam per Jenis Jadwal diambil dari setting 'shift_types_config'
 * (sama seperti shift-schedule.js) - fallback-nya SENGAJA memanggil
 * shiftSchedule._defaultConfig() (bukan disalin ulang ke sini) supaya kalau
 * default jam kerja itu diubah di shift-schedule.js, tempat lain otomatis
 * ikut sinkron, tidak perlu diubah 2 tempat.
 */

let _shiftTypesConfigFullCache = null;

/**
 * preloadedSettingsRes (opsional, PERBAIKAN PERFORMA) - hasil api.getSettings()
 * yang SUDAH diambil sebelumnya, dipakai supaya fungsi ini tidak perlu
 * fetch ulang 'Settings' kalau pemanggilnya (mis. admin-reports.js) kebetulan
 * sudah punya hasilnya dari Promise.all/allSettled miliknya sendiri. Kalau
 * tidak diisi (semua pemanggil LAIN, tidak berubah), tetap fetch sendiri
 * seperti biasa.
 */
async function getShiftTypesConfigFull(preloadedSettingsRes) {
    if (_shiftTypesConfigFullCache) return _shiftTypesConfigFullCache;

    let config = null;
    try {
        const res = preloadedSettingsRes || await api.getSettings();
        const raw = res.success && res.data ? res.data['shift_types_config'] : null;
        config = raw ? JSON.parse(raw) : null;
    } catch (e) {
        console.error('Gagal memuat shift_types_config lengkap:', e);
    }

    if (!config || !Object.keys(config).length) {
        config = (typeof shiftSchedule !== 'undefined' && shiftSchedule._defaultConfig)
            ? shiftSchedule._defaultConfig()
            : {};
    }

    _shiftTypesConfigFullCache = config;
    return config;
}

// Ambil GRUP jadwal (dayGroup biasa, ATAU shiftOption Pagi/Siang/Malam untuk
// Jenis Jadwal rosterCheck) yang berlaku untuk 1 baris absensi - bukan cuma
// array sesi-nya saja, supaya "batasLambat"/"toleransi" di level grup ini
// (lihat halaman Jadwal Shift: field "Batas terlambat" & "Toleransi
// (menit)") ikut bisa dibaca oleh getSessionAttendanceLabel() di bawah,
// PERSIS sumber yang sama dipakai backend (_determineStatus() di
// Attendance.gs) buat menentukan status Hadir/Terlambat per hari.
function _groupForShiftRaw(configAll, shiftRaw, dateStr) {
    const raw = String(shiftRaw || '').trim();
    if (!raw || !configAll) return null;

    // 1) Jenis Jadwal biasa, tanpa embel-embel sesi (Reguler, TRD, Operator - 24 Jam, dst)
    if (configAll[raw]) {
        return _groupFromDayGroups(configAll[raw], dateStr);
    }

    // PERBAIKAN (8 Sep 2026): langkah #2 & #3 di bawah SEBELUMNYA
    // mencocokkan raw ke rekonstruksi "<key> - <label>" secara case-
    // SENSITIVE dan EXACT (termasuk syarat dayGroups.length > 1 khusus
    // di #3) - kalau nama Jenis Jadwal-nya sendiri sudah berakhiran kata
    // yang sama dengan label sesi (mis. "Operator - 24 Jam Malam" dengan
    // sesi "Malam", tersimpan sebagai "Operator - 24 Jam Malam - Malam" -
    // lihat catatan yang sama di _formatShiftDisplay() di absensi.js),
    // pencocokan bisa gagal kalau ada perbedaan spasi/besar-kecil huruf
    // sekecil apa pun. Perbandingan di bawah sekarang trim() + lowercase,
    // dan syarat "harus >1 sesi" di #3 DIHAPUS (cuma dipakai dulu sebagai
    // heuristik longgar, bukan syarat sebenarnya - kalau memang ada
    // key+label yang cocok persis, pakai saja, apa pun jumlah sesinya).
    const rawLower = raw.toLowerCase();

    // 2) Jenis Jadwal dengan shiftOptions (BNA Amuntai/SATPAM Pagi/Siang/
    // Malam) - kolom shift-nya sudah tercatat sebagai "<key> - <Label Sesi>"
    // sejak clock-in (lihat saveAttendanceData() di Attendance.gs).
    for (const key of Object.keys(configAll)) {
        const opts = configAll[key].shiftOptions;
        if (!opts) continue;
        for (const optKey of Object.keys(opts)) {
            const label = opts[optKey].label || optKey;
            if (rawLower === `${key} - ${label}`.trim().toLowerCase()) {
                return opts[optKey] || null;
            }
        }
    }

    // 3) Jenis Jadwal rosterCheck TANPA shiftOptions eksplisit tapi punya
    // LEBIH DARI SATU dayGroups (mis. "Operator - 24 Jam" dengan grup
    // "Pagi"/"Malam") - kolom shift-nya juga tercatat "<key> - <Label
    // Grup>" (SAMA seperti kasus #2 di atas), TAPI konfigurasi shiftOptions
    // untuk grup-grup ini TIDAK PERNAH disimpan ke setting
    // 'shift_types_config' - ia cuma disintesis on-the-fly di backend lewat
    // _getEffectiveRosterShiftOptions() (lihat Attendance.gs) tiap kali
    // checkAttendanceAccess() dipanggil. Tanpa langkah ini, shift jenis ini
    // tidak pernah ketemu groupnya di sini, sehingga getSessionAttendanceLabel()
    // selalu return null dan label Hadir/Hadir Terlambat/Terlambat per sesi
    // tidak pernah muncul untuk shift ini di Riwayat maupun Rekap. Sintesis
    // di bawah SENGAJA dibuat identik (nama key "grp0"/"grp1"/dst, label
    // dari g.label, fallback "Sesi N") dengan _getEffectiveRosterShiftOptions
    // supaya kedua sisi selalu sepakat.
    for (const key of Object.keys(configAll)) {
        const cfg = configAll[key];
        if (cfg.shiftOptions) continue; // sudah ditangani di langkah #2
        const groups = cfg.dayGroups || [];
        for (let idx = 0; idx < groups.length; idx++) {
            const label = groups[idx].label || `Sesi ${idx + 1}`;
            if (rawLower === `${key} - ${label}`.trim().toLowerCase()) {
                return {
                    batasLambat: groups[idx].batasLambat,
                    toleransi: groups[idx].toleransi,
                    sessions: groups[idx].sessions || []
                };
            }
        }
    }

    return null;
}

function _groupFromDayGroups(shiftConfig, dateStr) {
    if (!shiftConfig || shiftConfig.shiftOptions) return null;
    const dayGroups = shiftConfig.dayGroups || [];
    if (!dayGroups.length) return null;

    // Jam 12 siang supaya perhitungan hari-nya aman dari pergeseran tanggal
    // akibat timezone browser (tanggalnya sendiri "YYYY-MM-DD" tanpa jam).
    const d = new Date(`${dateStr}T12:00:00`);
    if (isNaN(d.getTime())) return dayGroups[0] || null;

    const dow = d.getDay();
    const group = dayGroups.find(g => (g.days || []).includes(dow)) || dayGroups[0];
    if (group.libur) return null;
    return group || null;
}

// BUGFIX (24 September 2026): SEBELUMNYA regex di bawah cuma mengenali
// titik dua ("14:28"), padahal jam yang benar-benar tersimpan/dikirim
// selalu notasi titik ala Indonesia dari toLocaleTimeString('id-ID', ...)
// (lihat dateTime.formatTime(), main.js) - yaitu "14.28", BUKAN "14:28".
// Akibatnya fungsi ini SELALU balikin null untuk setiap jam sesi asli,
// getSessionAttendanceLabel() di bawah ikut SELALU balikin null, dan
// label "Hadir Tepat Waktu"/"Hadir Terlambat"/"Terlambat" tidak pernah
// muncul di Riwayat Absensi (karyawan) maupun Rekap Absensi (admin) -
// begitu juga badge Terlambat/Hadir Terlambat yang dihitung dari fungsi
// yang sama. Sekarang titik ATAU titik dua sama-sama diterima - PERSIS
// pola yang sudah dipakai _toMinutes() di absensi.js
// (`.replace('.', ':')`) untuk keperluan lain di file yang sama, cuma
// disamakan juga di sini.
function _toMinutesSafe(timeStr) {
    if (!timeStr) return null;
    const m = String(timeStr).trim().match(/^(\d{1,2})[:.](\d{2})/);
    if (!m) return null;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

/**
 * Status 1 SESI - dibandingkan ke "jam target" (bukan batas toleransi
 * terlambat) sesi itu di jadwal:
 * - Istirahat Keluar/Istirahat Masuk: "Hadir Tepat Waktu" kalau <= jam
 *   target. Kalau lewat: 3 TINGKAT (sejak 26 September 2026) memakai
 *   "Toleransi (menit)" di level grup jadwal, dihitung dari jam target
 *   sesi ini (BUKAN dari Batas Terlambat Masuk): lewat target s/d target
 *   + toleransi -> "Hadir Terlambat"; lewat target + toleransi ->
 *   "Terlambat". Kalau Toleransi grup itu 0/kosong, tetap 2 tingkat
 *   seperti dulu (lewat target = "Hadir Terlambat") - lihat catatan di
 *   bawah.
 * - Masuk (clockIn): PAKAI 3 TINGKAT sesuai "Batas Terlambat" & "Toleransi
 *   (menit)" di halaman Jadwal Shift (lihat PERBAIKAN di bawah) - BUKAN
 *   cuma dibanding jam target sesi seperti field lain.
 * - Pulang (clockOut): SELALU "Pulang Biasa", tidak pernah dinilai
 *   terlambat - pulang lewat jam target itu wajar, bukan pelanggaran.
 * Mengembalikan null kalau nilainya bukan jam (mis. "Cuti Tahunan"/"Izin"/
 * label Dinas Luar) atau jam target-nya tidak ketemu - supaya rendering-nya
 * fallback ke tampilan apa adanya untuk kasus itu.
 */
function getSessionAttendanceLabel(configAll, shiftRaw, dateStr, field, actualValue) {
    const actualMinutes = _toMinutesSafe(actualValue);
    if (actualMinutes == null) return null;

    const group = _groupForShiftRaw(configAll, shiftRaw, dateStr);
    const sessions = group ? (group.sessions || null) : null;
    const sesi = sessions ? sessions.find(s => s.field === field) : null;
    const targetMinutes = sesi ? _toMinutesSafe(sesi.time) : null;
    if (targetMinutes == null) return null;

    // Sesi Pulang (clockOut) SENGAJA tidak dinilai tepat waktu/terlambat -
    // pulang lewat jam target itu wajar (karyawan masih di tempat kerja
    // lebih lama, bukan soal kedisiplinan seperti telat Masuk), jadi
    // labelnya cuma penanda "Pulang Biasa", bukan Hadir Tepat Waktu/
    // Terlambat.
    if (field === 'clockOut') {
        return { late: false, text: 'Pulang' };
    }

    // PERBAIKAN: khusus sesi Masuk (clockIn), status dipecah jadi 3 tingkat
    // memakai "Batas Terlambat" & "Toleransi (menit)" di level GRUP jadwal
    // (dayGroup biasa, atau shiftOption Pagi/Siang/Malam untuk Jenis
    // Jadwal rosterCheck) - PERSIS field yang sama diisi admin di halaman
    // Jadwal Shift, dan PERSIS sumber yang sama dipakai backend
    // (_determineStatus() di Attendance.gs) buat status Hadir/Terlambat
    // per hari - supaya batas hitungnya tidak pernah beda antara badge
    // rekap harian dengan label per-sesi di tabel ini:
    //   - Mulai Bisa Absen  s/d  Batas Terlambat            -> Hadir Tepat Waktu
    //   - Batas Terlambat   s/d  Batas Terlambat + Toleransi -> Hadir Terlambat
    //   - Lewat Batas Terlambat + Toleransi                  -> Terlambat
    if (field === 'clockIn' && group) {
        const batasLambatMinutes = _toMinutesSafe(group.batasLambat);
        if (batasLambatMinutes != null) {
            const toleransi = typeof group.toleransi === 'number' ? group.toleransi : 0;

            // BUGFIX (17 September 2026): PERSIS logic yang sama dengan
            // _determineStatus() di Attendance.gs (backend, sudah dibetulkan
            // sejak 16 September 2026) - SEBELUMNYA untuk shift yang
            // melewati tengah malam (mis. Jaga Malam: Masuk ~21:00, batas
            // terlambat 21:xx, Pulang paginya ~04:xx/05:xx - jam Pulang
            // target LEBIH KECIL dari batas terlambat Masuk), jam Masuk
            // yang sebenarnya terjadi di DINI HARI (mis. 04:47 - bisa
            // terjadi kalau percobaan absen tercatat ulang setelah tengah
            // malam akibat sinkronisasi) dibandingkan MENTAH ke
            // batasLambat tanpa memperhitungkan bahwa itu sudah
            // "menyeberang" ke hari berikutnya: 04:47 (287 menit) vs batas
            // 21:00 (1260 menit) salah dibaca "belum lewat batas" (287 <=
            // 1260) -> tersimpul "Hadir Tepat Waktu", padahal seharusnya
            // jelas "Terlambat". Backend sudah benar sejak perbaikan
            // sebelumnya; sekarang label per-sesi di Riwayat/Rekap ini
            // disamakan juga, supaya keduanya tidak pernah lagi berbeda
            // kesimpulan untuk kasus yang identik.
            let actualMinutesForLateCheck = actualMinutes;
            const sesiPulangUntukLateCheck = sessions ? sessions.find(s => s.field === 'clockOut') : null;
            if (sesiPulangUntukLateCheck && sesiPulangUntukLateCheck.time) {
                const pulangMinutesUntukLateCheck = _toMinutesSafe(sesiPulangUntukLateCheck.time);
                if (pulangMinutesUntukLateCheck != null && pulangMinutesUntukLateCheck < batasLambatMinutes && actualMinutes < pulangMinutesUntukLateCheck) {
                    actualMinutesForLateCheck = actualMinutes + 1440;
                }
            }

            if (actualMinutesForLateCheck <= batasLambatMinutes) {
                return { late: false, text: 'Hadir Tepat Waktu' };
            }
            if (actualMinutesForLateCheck <= batasLambatMinutes + toleransi) {
                return { late: true, text: 'Hadir Terlambat' };
            }
            return { late: true, veryLate: true, text: 'Terlambat' };
        }
        // "Batas Terlambat" tidak diisi di konfigurasi jadwal ini - biarkan
        // jatuh ke logika lama di bawah (dibanding Jam Target sesi saja)
        // supaya tetap ada labelnya, bukan kosong sama sekali.
    }

    // BUGFIX (29 September 2026): sesi ANTARA (Malam/Malam 2 = breakStart/
    // breakEnd) pada shift yang melewati tengah malam (Masuk malam, Pulang
    // pagi - mis. Jaga Malam). SEBELUMNYA jam absen dan jam target sesi
    // dibandingkan sebagai "menit dalam sehari" polos. Kalau jam target
    // Malam ada SEBELUM tengah malam (mis. 23:45 = 1425) tapi karyawan
    // absen Malam-nya di PAGI hari berikutnya (mis. 08:40 = 520), angka
    // 520 dianggap lebih kecil dari 1425 -> salah kebaca "Hadir Tepat
    // Waktu", padahal jelas sudah telat berjam-jam. Sekarang keduanya
    // dihitung sebagai "menit sejak jendela Masuk dibuka" (pola SAMA
    // dengan _isSessionOpen() di absensi.js & saveAttendanceData() di
    // backend), sehingga urutannya benar secara kronologis. Aturan
    // toleransinya SAMA seperti blok Istirahat/Kembali di bawah (toleransi
    // > 0: 3 tingkat; toleransi 0: 2 tingkat). Hanya aktif untuk shift
    // yang jam Pulang-nya lebih kecil dari jam buka Masuk (melewati tengah
    // malam) - shift siang seperti Reguler TIDAK terpengaruh sama sekali.
    if ((field === 'breakStart' || field === 'breakEnd') && sessions) {
        const sesiMasukWrap  = sessions.find(s => s.field === 'clockIn');
        const sesiPulangWrap = sessions.find(s => s.field === 'clockOut');
        const masukOpenWrap  = sesiMasukWrap ? _toMinutesSafe(sesiMasukWrap.opensAt) : null;
        const pulangWrap     = sesiPulangWrap ? _toMinutesSafe(sesiPulangWrap.time) : null;
        if (masukOpenWrap != null && pulangWrap != null && pulangWrap < masukOpenWrap) {
            const offsetFromMasuk = (m) => ((m - masukOpenWrap) % 1440 + 1440) % 1440;
            const actualOffset = offsetFromMasuk(actualMinutes);
            const targetOffset = offsetFromMasuk(targetMinutes);
            if (actualOffset <= targetOffset) {
                return { late: false, text: 'Hadir Tepat Waktu' };
            }
            const toleransiWrap = (group && typeof group.toleransi === 'number') ? group.toleransi : 0;
            if (toleransiWrap > 0) {
                if (actualOffset <= targetOffset + toleransiWrap) {
                    return { late: true, text: 'Hadir Terlambat' };
                }
                return { late: true, veryLate: true, text: 'Terlambat' };
            }
            return { late: true, text: 'Hadir Terlambat' };
        }
    }

    // BUGFIX (25 September 2026): sesi yang jam target-nya menyeberang
    // tengah malam (mis. shift Malam: Istirahat target 00:00, Istirahat
    // Masuk target 00:05, tapi "Mulai bisa absen" 23:45/23:47). Sebagai
    // "menit dalam sehari", 00:00 = 0 dan 00:05 = 5 - jauh lebih KECIL
    // dari jam absen sungguhan di malam sebelum tengah malam (mis. 23:46
    // = 1426), sehingga pembandingan mentah di bawah (1426 > 0) salah
    // membaca "sudah lewat target" -> Hadir Terlambat, padahal absen
    // 23:46 itu SEBELUM tengah malam yang dimaksud target 00:00.
    // Deteksinya pakai "opensAt" sesi ini sendiri: kalau opensAt LEBIH
    // BESAR dari jam target, berarti target-nya ada di hari berikutnya.
    // Kalau jam absen sungguhan masih >= opensAt (masih di malam sebelum
    // tengah malam), itu pasti belum lewat target -> Hadir Tepat Waktu.
    // Kalau jam absen sudah di dini hari (< opensAt, mis. 00:10 untuk
    // target 00:05), lanjut ke pembandingan biasa di bawah supaya yang
    // memang telat sesudah tengah malam tetap benar kebaca Terlambat.
    // Sesi siang/normal tidak terpengaruh (opensAt-nya selalu <= target).
    const opensAtMinutes = sesi ? _toMinutesSafe(sesi.opensAt) : null;
    if (opensAtMinutes != null && opensAtMinutes > targetMinutes && actualMinutes >= opensAtMinutes) {
        return { late: false, text: 'Hadir Tepat Waktu' };
    }

    // PERUBAHAN (26 September 2026): sesi Istirahat & Kembali sekarang
    // juga 3 tingkat, memakai "Toleransi (menit)" grup jadwal yang sama
    // dengan sesi Masuk, tapi DIHITUNG dari jam target sesi ini sendiri
    // (bukan dari Batas Terlambat Masuk): lewat target s/d target +
    // toleransi -> Hadir Terlambat; lewat target + toleransi ->
    // Terlambat (flag veryLate - warna merahnya otomatis dari pemanggil
    // yang sudah membaca lbl.veryLate). SEBELUMNYA absen Istirahat/Kembali
    // yang telat berjam-jam (mis. jam 07:46 untuk target 00:00) tetap
    // berlabel "Hadir Terlambat" sama seperti telat semenit.
    // SENGAJA hanya aktif kalau toleransi grup > 0: banyak grup jadwal
    // (mis. Reguler Senin-Kamis) toleransinya 0 karena memang tidak ada
    // masa tenggang untuk Masuk - kalau angka 0 itu ikut dipakai di sini,
    // setiap Istirahat yang telat 1 menit langsung jadi "Terlambat"
    // (merah), perubahan besar yang belum diminta. Untuk grup itu perilaku
    // lama dipertahankan (2 tingkat).
    // Urutannya sesudah pengecekan seberang-tengah-malam di atas, jadi
    // absen 23:46 untuk target 00:00 sudah keluar sebagai Tepat Waktu
    // sebelum sampai sini; yang sampai sini dari shift Malam adalah absen
    // sesudah tengah malam (00:xx s/d pagi), dihitung terhadap target
    // 00:00/00:05 secara normal.
    if ((field === 'breakStart' || field === 'breakEnd') && group) {
        const toleransiIstirahat = typeof group.toleransi === 'number' ? group.toleransi : 0;
        if (toleransiIstirahat > 0 && actualMinutes > targetMinutes) {
            if (actualMinutes <= targetMinutes + toleransiIstirahat) {
                return { late: true, text: 'Hadir Terlambat' };
            }
            return { late: true, veryLate: true, text: 'Terlambat' };
        }
    }

    return actualMinutes > targetMinutes
        ? { late: true, text: 'Hadir Terlambat' }
        : { late: false, text: 'Hadir Tepat Waktu' };
}

/**
 * Apakah sebuah baris Attendance ikut dihitung di badge "Terlambat"/"Hadir
 * Terlambat" per sesi. Sebelumnya hanya baris berstatus hadir/ontime/
 * terlambat/late; baris dengan status lain/kosong (mis. baris kembar hasil
 * sinkron ulang) tetap TAMPIL di tabel dengan label sesinya, tapi tidak
 * ikut terhitung - badge jadi lebih kecil dari yang terlihat di tabel.
 * Sekarang semua baris dihitung KECUALI Izin/Cuti (bukan kehadiran). Sesi
 * yang isinya bukan jam (mis. "Tidak Hadir"/"SPK") otomatis diabaikan oleh
 * getSessionAttendanceLabel() karena bukan angka jam.
 */
function isAttendanceRowCountable(statusLower) {
    const s = String(statusLower || '').toLowerCase();
    return s !== 'izin' && s !== 'cuti';
}

/**
 * Hitung jumlah KEJADIAN sesi Istirahat/Kembali yang berlabel "Terlambat"
 * (tingkat paling telat, lihat getSessionAttendanceLabel di atas) pada
 * sekumpulan baris Attendance. Dipakai badge/rekap "Terlambat" supaya
 * sesi Istirahat/Kembali ikut terhitung - sebelumnya badge itu cuma
 * mencerminkan sesi Masuk. Satu-satunya sumber hitungan ini (dipanggil dari
 * absensi.js dan admin-reports.js) supaya semua badge & rekap selalu sama.
 * Aturan barisnya SAMA dengan penghitungan "Hadir Terlambat" per kejadian
 * di tempat-tempat itu: hanya baris berstatus hadir/ontime/terlambat/late
 * (baris Izin/Cuti dilewati). Config belum termuat -> 0.
 */
function countBreakSessionsVeryLate(configAll, rows) {
    if (!configAll || !Array.isArray(rows)) return 0;
    let total = 0;
    rows.forEach(r => {
        const statusLower = String(r.status || '').toLowerCase();
        if (!isAttendanceRowCountable(statusLower)) return;
        ['breakStart', 'breakEnd'].forEach(field => {
            if (!r[field]) return;
            const lbl = getSessionAttendanceLabel(configAll, r.shift, r.date, field, r[field]);
            if (lbl && lbl.text === 'Terlambat') total++;
        });
    });
    return total;
}

/**
 * [PERBAIKAN 2026-12-21] Jumlah sesi berlabel "Terlambat" - dihitung PERSIS dari label yang tampil di tabel
 * (getSessionAttendanceLabel), BUKAN dari r.status.
 *
 * Kenapa: r.status adalah status Masuk yang BEKU saat baris pertama disimpan (lihat _determineStatus() di
 * Attendance.gs). Kalau batas/toleransi di Jadwal Shift berubah sesudahnya, atau nama shift baris itu
 * tidak dikenali lagi (labelnya jadi kosong), status beku itu masih "Terlambat" padahal tidak ada satu pun
 * sel berlabel "Terlambat" di tabel -> badge "Terlambat" lebih besar daripada yang kelihatan (mis. badge 5,
 * di tabel cuma 4). Cara ini sama dengan hitungan "Hadir Terlambat" yang sudah per-label.
 *
 * Yang dihitung: sel Masuk, Istirahat, Kembali berlabel "Terlambat" (tingkat paling telat). Pulang tidak ikut,
 * Izin/Cuti dilewati (isAttendanceRowCountable). abaikanIstirahat = true (TRD) -> hanya Masuk.
 * Mengembalikan null kalau config belum termuat, supaya pemanggil memakai hitungan lama sementara.
 */
function hitungTerlambatSesi(configAll, rows, abaikanIstirahat) {
    if (!configAll || !Array.isArray(rows)) return null;
    const fields = abaikanIstirahat ? ['clockIn'] : ['clockIn', 'breakStart', 'breakEnd'];
    let total = 0;
    rows.forEach(r => {
        if (!isAttendanceRowCountable(String(r.status || '').toLowerCase())) return;
        fields.forEach(field => {
            if (!r[field]) return;
            const lbl = getSessionAttendanceLabel(configAll, r.shift, r.date, field, r[field]);
            if (lbl && lbl.text === 'Terlambat') total++;
        });
    });
    return total;
}

window.getShiftTypesConfigFull = getShiftTypesConfigFull;
window.getSessionAttendanceLabel = getSessionAttendanceLabel;
window.countBreakSessionsVeryLate = countBreakSessionsVeryLate;
window.hitungTerlambatSesi = hitungTerlambatSesi;
window.isAttendanceRowCountable = isAttendanceRowCountable;

/**
 * [TAMBAHAN 2026-12-18] Estimasi Potongan (badge di Rekap Absensi admin & Riwayat Absensi karyawan).
 * - Terlambat, Tidak Hadir, dan Izin Keluar Kantor (per sesi, termasuk Pulang) -> "Potongan Per Kali".
 * - Izin Harian disetujui yang MELEWATI kuota tahunan (default 2 hari) -> "Potongan Per Hari" per hari kelebihan.
 * Tarif mengikuti kategori karyawan (status pekerjaan + jabatan/role). Hanya ESTIMASI untuk tampilan.
 */
const PotonganAbsensi = {
    POTONGAN_HITUNG_TERLAMBAT: false, // Terlambat tidak ikut potongan per kali
    TARIF: {
        manajer:     { label: 'Manajer',             hari: 257000, kali: 64250 },
        kepalaspi:   { label: 'Kepala SPI',          hari: 257000, kali: 64250 },
        asmen:       { label: 'Asisten Manajer',     hari: 182000, kali: 45500 },
        jafung:      { label: 'Pejabat Fungsional',  hari: 182000, kali: 45500 },
        auditor:     { label: 'Asmen Auditor',       hari: 182000, kali: 45500 },
        staf:        { label: 'Staf',                hari: 125000, kali: 31250 },
        kontrak:     { label: 'Kontrak',             hari: 32000,  kali: 8000 },
        outsourcing: { label: 'Outsourcing',         hari: 32000,  kali: 8000 }
    },

    // Kategori tarif dari data karyawan (statusPekerjaan, jabatan/position, role). null = tidak ada tarif (mis. Direktur).
    kategori(emp) {
        if (!emp) return null;
        const low = v => String(v || '').toLowerCase();
        const sp = low(emp.statusPekerjaan);
        if (/outsourc|outsorsing|kopkar/.test(sp)) return 'outsourcing';
        if (/kontrak/.test(sp)) return 'kontrak';
        const jab = low(emp.jabatan || emp.position);
        const role = low(emp.role);
        if (role === 'direktur' || /direktur/.test(jab)) return null;
        if (/kepala\s+(spi|bagian)/.test(jab)) return 'kepalaspi';
        if (/auditor/.test(jab)) return 'auditor';
        if (/asisten\s+manajer|asmen/.test(jab) || role === 'asmen') return 'asmen';
        if (/fungsional|jafung/.test(jab)) return 'jafung';
        if (/manajer|manager/.test(jab) || role === 'manajer') return 'manajer';
        return 'staf';
    },

    rupiah(n) {
        return 'Rp ' + Math.round(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    },

    // Izin Keluar Kantor dihitung PER SESI: tiap sesi (Masuk/Istirahat Keluar/Istirahat Masuk/Pulang) yang berstatus
    // "Izin Keluar Kantor" = 1 kali (sesi Pulang ikut dihitung). rows = baris absensi karyawan.
    sesiKeluarKantor(rows, cekTanggal) {
        let n = 0;
        (rows || []).forEach(r => {
            if (!cekTanggal(String(r.date || ''))) return;
            ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].forEach(f => { if (r[f] === 'Izin Keluar Kantor') n++; });
        });
        return n;
    },

    // Jumlah Izin Keluar Kantor (disetujui) milik userId pada periode (cekTanggal(dateStr) -> boolean).
    keluarKantor(izinList, userId, cekTanggal) {
        return (izinList || []).filter(i => String(i.userId) === String(userId) && i.type === 'keluar_kantor'
            && i.status === 'approved' && cekTanggal(String(i.date || ''))).length;
    },

    // Jumlah HARI Izin Harian (disetujui) yang melewati kuota tahunan, dan tanggal mulainya jatuh di periode.
    izinLebih(izinList, userId, kuota, cekTanggal) {
        const q = Number.isFinite(Number(kuota)) ? Number(kuota) : 2;
        const list = (izinList || []).filter(i => String(i.userId) === String(userId) && i.type === 'izin_harian' && i.status === 'approved')
            .sort((a, b) => String(a.date).localeCompare(String(b.date)));
        const kum = {};
        let lebih = 0;
        list.forEach(i => {
            const thn = String(i.date || '').substring(0, 4);
            const dur = parseInt(i.duration, 10) || 0;
            const awal = kum[thn] || 0;
            const akhir = awal + dur;
            if (cekTanggal(String(i.date || ''))) lebih += Math.max(0, akhir - Math.max(awal, q));
            kum[thn] = akhir;
        });
        return lebih;
    },

    // [TAMBAHAN] Karyawan TRD: potongan HANYA dihitung dari sesi Masuk dan Pulang (Istirahat/Kembali diabaikan).
    isTRD(emp) {
        return !!emp && /^trd\b/i.test(String(emp.shift || '').trim());
    },

    // [TAMBAHAN] SEMUA karyawan: sesi Pulang yang kosong (strip) dianggap "Tidak Hadir" bila di hari berikutnya
    // karyawan itu sudah absen Masuk. TRD: cukup Masuk hari berikutnya; shift lain (mis. Operator/Jaga Malam yang
    // Pulang-nya jatuh di pagi hari berikutnya): Masuk baru dianggap bukti bila minimal 2 hari sesudahnya. Hanya tampilan/hitungan (data asli tidak diubah; baris disalin).
    // rows = baris absensi SATU karyawan (urutan bebas). Mengembalikan array baru.
    tandaiPulangTRD(rows) {
        if (!Array.isArray(rows) || rows.length < 2) return rows;
        const waktu = v => /^\d{1,2}[:.]\d{2}/.test(String(v || '').trim());
        const trd = r => r && /^trd\b/i.test(String(r.shift || '').trim());
        const tambah = (d, n) => { const t = new Date(String(d) + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().substring(0, 10); };
        let masukTerakhir = '';
        rows.forEach(r => { if (r && !r._syntheticTidakHadir && waktu(r.clockIn) && String(r.date || '') > masukTerakhir) masukTerakhir = String(r.date); });
        if (!masukTerakhir) return rows;
        return rows.map(r => {
            if (!r || r._syntheticTidakHadir || String(r.clockOut || '').trim()) return r;
            if (!waktu(r.clockIn) || !/^\d{4}-\d{2}-\d{2}/.test(String(r.date || ''))) return r;
            if (masukTerakhir < tambah(String(r.date).substring(0, 10), trd(r) ? 1 : 2)) return r;
            return Object.assign({}, r, { clockOut: 'Tidak Hadir' });
        });
    },

    // [TAMBAHAN 22 Des 2026] Sesi yang KOSONG ("-") pada hari yang SUDAH LEWAT dan sudah ada absennya
    // (mis. Masuk ada, Pulang/Istirahat/Kembali kosong) ditandai 'Tidak Hadir' (hanya di tampilan/hitungan, baris disalin)
    // -> oleh tampilan diubah menjadi "Terlewat" karena harinya sudah ada absen. Hari tanpa absen sama sekali tidak disentuh.
    // Hanya sesi yang ada di menu Jadwal Shift untuk hari itu (cfg); Operator 24 Jam hanya Masuk & Pulang.
    // Hari ini tidak disentuh; shift yang melewati tengah malam baru dinilai setelah 2 hari (Pulang-nya di pagi berikutnya).
    tandaiTerlewat(rows, cfg, todayYMD) {
        if (!Array.isArray(rows) || !rows.length || !cfg) return rows;
        const today = todayYMD || ((typeof dateTime !== 'undefined' && dateTime.getLocalDate) ? dateTime.getLocalDate() : '');
        if (!today) return rows;
        const tambah = (d, n) => { const t = new Date(String(d) + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().substring(0, 10); };
        const waktu = v => /^\d{1,2}[:.]\d{2}/.test(String(v || '').trim());
        return rows.map(r => {
            if (!r || r._syntheticTidakHadir || r._syntheticLibur) return r;
            const tgl = String(r.date || '').substring(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) return r;
            if (!isAttendanceRowCountable(String(r.status || '').toLowerCase())) return r;
            if (!['clockIn', 'breakStart', 'breakEnd', 'clockOut'].some(f => waktu(r[f]))) return r;
            const group = _groupForShiftRaw(cfg, r.shift, tgl);
            const sessions = (group && group.sessions) || [];
            const shiftStr = String(r.shift || '').trim();
            if (!sessions.length) return r; // sesi yang dinilai = sesi di menu Jadwal Shift untuk hari itu (mis. Jumat: Masuk & Pulang saja)
            const duaSesi = /^operator\s*-?\s*24\s*jam/i.test(shiftStr);
            const sesiMasuk = sessions.find(s => s.field === 'clockIn'), sesiPulang = sessions.find(s => s.field === 'clockOut');
            const mMasuk = sesiMasuk ? _toMinutesSafe(sesiMasuk.time) : null, mPulang = sesiPulang ? _toMinutesSafe(sesiPulang.time) : null;
            const lewatTengahMalam = /^jaga\s*malam\b/i.test(shiftStr) || (mMasuk != null && mPulang != null && mPulang < mMasuk);
            const batas = tambah(tgl, lewatTengahMalam ? 2 : 1);
            if (today < batas) return r;
            let salin = null;
            ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].forEach(f => {
                if (String(r[f] || '').trim()) return;
                if (duaSesi && (f === 'breakStart' || f === 'breakEnd')) return;
                if (!sessions.some(s => s.field === f)) return;
                if (!salin) salin = Object.assign({}, r);
                salin[f] = 'Tidak Hadir';
            });
            return salin || r;
        });
    },

    // Untuk TRD: koreksi hitungan `hit` (yang dihitung dari semua sesi) supaya cuma Masuk & Pulang.
    // - Terlambat: kurangi sesi Istirahat/Kembali yang berlabel "Terlambat" (ikut terhitung di total pemanggil).
    // - Tidak Hadir: kurangi sesi Istirahat/Kembali yang "Tidak Hadir".
    // - Izin Keluar Kantor: hanya sesi Masuk & Pulang.
    // rows = baris absensi periode; cek = filter tanggal; cfg = config shift lengkap (boleh null).
    sesuaikanTRD(emp, hit, rows, cek, cfg) {
        // Hari "Terjadwal, tidak ada absen": TRD & Operator 24 Jam = 2 sesi (Masuk, Pulang); selain itu sebanyak sesi
        // shift itu pada hari tsb menurut menu Jadwal Shift (mis. Reguler 4 sesi, Jumat 2 sesi). Tiap sesi = 1 kali.
        // hit.tidakHadir sudah memuat 1 kali per hari, jadi di sini hanya ditambah selisihnya.
        const duaSesi = this.isTRD(emp) || /^operator\s*-?\s*24\s*jam/i.test(String((emp && emp.shift) || '').trim());
        let tambahan = 0;
        (rows || []).forEach(r => {
            if (!r || !r._syntheticTidakHadir || r._belumAbsen || !cek(String(r.date || ''))) return;
            let n = 4;
            if (duaSesi) n = 2;
            else if (cfg) {
                const g = _groupForShiftRaw(cfg, r.shift || (emp && emp.shift), String(r.date || '').substring(0, 10));
                if (g && g.sessions && g.sessions.length) n = g.sessions.length;
            }
            tambahan += Math.max(1, n) - 1;
        });
        hit = Object.assign({}, hit, { tidakHadir: (hit.tidakHadir || 0) + tambahan });
        if (!duaSesi) return hit;
        // TRD: Pulang yang kosong pada tanggal yang sudah lewat tetap dihitung 1 kali, walau belum ada Masuk
        // sesudahnya (hari ini tidak dihitung). Yang sudah ditandai "Tidak Hadir" tidak terhitung dua kali.
        // TRD & Operator 24 Jam: hanya sesi Masuk & Pulang yang dihitung (Istirahat/Kembali diabaikan).
        const hariIni = new Date(Date.now() + 8 * 3600000).toISOString().substring(0, 10); // tanggal WITA
        const pulangKosong = !this.isTRD(emp) ? 0 : (rows || []).filter(r => r && !r._syntheticTidakHadir && /^\d{1,2}[:.]\d{2}/.test(String(r.clockIn || '').trim())
            && !String(r.clockOut || '').trim() && String(r.date || '') < hariIni && cek(String(r.date || ''))).length;
        hit = Object.assign({}, hit, { tidakHadir: (hit.tidakHadir || 0) + pulangKosong });
        let brkLate = 0, brkTH = 0, kk = 0;
        (rows || []).forEach(r => {
            if (!r || r._syntheticTidakHadir) return;
            if (!cek(String(r.date || ''))) return;
            ['breakStart', 'breakEnd'].forEach(f => {
                if (!r[f]) return;
                if (r[f] === 'Tidak Hadir') { brkTH++; return; }
                if (cfg && typeof isAttendanceRowCountable === 'function' && isAttendanceRowCountable(String(r.status || '').toLowerCase())) {
                    const lbl = getSessionAttendanceLabel(cfg, r.shift, r.date, f, r[f]);
                    if (lbl && lbl.text === 'Terlambat') brkLate++;
                }
            });
            ['clockIn', 'clockOut'].forEach(f => { if (r[f] === 'Izin Keluar Kantor') kk++; });
        });
        return Object.assign({}, hit, {
            terlambat: Math.max(0, (hit.terlambat || 0) - brkLate),
            tidakHadir: Math.max(0, (hit.tidakHadir || 0) - brkTH),
            keluarKantor: kk
        });
    },

    // HTML badge. null/'' kalau kategori tidak punya tarif.
    badgeHtml(emp, hit) {
        const kat = this.kategori(emp);
        if (!kat) return '';
        const t = this.TARIF[kat];
        // Potongan per kali = Izin Keluar Kantor + Terlewat + Tidak Hadir (tiap sesi = 1 kali; hit.tidakHadir sudah memuat Terlewat).
        // Terlambat TIDAK dipotong (ubah POTONGAN_HITUNG_TERLAMBAT ke true bila kebijakan berubah).
        const kali = (this.POTONGAN_HITUNG_TERLAMBAT ? (hit.terlambat || 0) : 0) + (hit.tidakHadir || 0) + (hit.keluarKantor || 0);
        const total = kali * t.kali + (hit.izinLebih || 0) * t.hari;
        const rinci = `${t.label}: Rp ${t.kali.toLocaleString('id-ID')}/kali x ${kali} (Tidak Hadir + Terlewat ${hit.tidakHadir || 0}, Izin Keluar Kantor ${hit.keluarKantor || 0}${this.POTONGAN_HITUNG_TERLAMBAT ? ', Terlambat ' + (hit.terlambat || 0) : ''}) + Rp ${t.hari.toLocaleString('id-ID')}/hari x ${hit.izinLebih || 0} hari Izin Harian melebihi kuota`;
        return `<span title="${rinci}" style="background:#EDE9FE;color:#5B21B6;padding:3px 10px;border-radius:20px;font-weight:600;"><i class="fas fa-money-bill-wave" style="margin-right:4px;"></i>Estimasi Potongan ${this.rupiah(total)}</span>`;
    }
};
window.PotonganAbsensi = PotonganAbsensi;

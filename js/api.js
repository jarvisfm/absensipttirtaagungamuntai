/**
 * Portal Karyawan - API Layer
 * Abstraction layer for backend communication
 * 
 * Mode:
 * - Jika API_BASE_URL kosong → fallback ke localStorage (untuk testing lokal)
 * - Jika API_BASE_URL diisi → semua request dikirim ke Google Apps Script
 */

const API_BASE_URL = 'https://script.google.com/macros/s/AKfycbz3qeYiMdaJ1gvnpnv5j2cKp4JNQb0_QuW0XwTRkOETRQ4C2R8Med4I3VrSlCHyoLrO/exec'; // Kosongkan untuk mode localStorage, isi dengan URL Web App GAS

// URL Cloudflare Worker untuk jalur cepat cek sesi (24 September 2026).
// Kosong = fitur nonaktif, semua cek sesi tetap lewat Apps Script seperti biasa.
// Isi setelah Worker di-deploy, contoh: 'https://absensi-sesi.xxxx.workers.dev'
const SESSION_WORKER_URL = 'https://absensi-sesi.absensi-taa.workers.dev';

// [TAMBAHAN 8 Okt 2026] Cara halaman Absensi mengambil jadwal & absen hari ini
// (getAbsensiPageData):
//   'off'    = HANYA Apps Script (perilaku lama).
//   'shadow' = TETAP pakai hasil Apps Script untuk tampilan, tapi Worker juga
//              menghitung di belakang layar dan hasilnya dibandingkan; laporan
//              cocok/beda dikirim ke tabel shadow_log di D1 (karyawan tidak
//              merasakan perbedaan apa pun). INI MODE UJI.
//   'worker' = pakai hasil Worker (cepat); kalau Worker menyerahkan/gagal,
//              otomatis jatuh balik ke Apps Script.
const ABSENSI_PAGE_DATA_MODE = 'shadow';

// [TAMBAHAN 18 Nov 2026] BACKEND BARU (Node.js + PostgreSQL) untuk aksi BACA.
//   BACKEND_BARU_MODE:
//     'off' = semua aksi tetap ke Apps Script (perilaku lama).  <-- awal
//     'on'  = aksi pada daftar BACKEND_BARU_AKSI dicoba ke backend baru dulu;
//             kalau backend baru tidak terjangkau, lambat, atau tidak menjawab
//             success:true, otomatis jatuh balik ke Apps Script (jawaban resmi,
//             termasuk pesan galat seperti "Sesi tidak valid").
//   BACKEND_BARU_URL: alamat HTTPS backend baru (mis. https://api.namadomain.id). Kosong = nonaktif.
// Hanya aksi yang SUDAH terbukti COCOK 100% dengan Apps Script (skrip bandingkan.js) yang boleh masuk daftar.
// Untuk mematikan 1 aksi: hapus namanya dari daftar. Untuk mematikan semuanya: ubah MODE ke 'off'.
const BACKEND_BARU_URL = 'https://api-absensi.pdamhsu.com';
const BACKEND_BARU_MODE = 'on';
// Tahap uji: HANYA akun dengan id di daftar ini yang memakai backend baru. Kosongkan ([]) untuk SEMUA akun.
const BACKEND_BARU_AKUN = ['1'];
const BACKEND_BARU_AKSI = new Set([
    // Absensi
    'getAttendance', 'getAllAttendance', 'getDashboardAttendance', 'getAttendanceReports', 'getTodayAttendanceForUser', 'getTodayAttendanceAll',
    // Pengaturan & jadwal
    'getSettings', 'getSettingByKey', 'getSchedule',
    // Karyawan
    'getEmployees', 'getKaryawanList', 'getKaryawanDetail', 'getApproverCandidates', 'getAsmenByBagian', 'getEmployeeProfile',
    // Cuti, izin, SPK, surat tugas, laporan, sanggahan
    'getLeaveBalance', 'getIzinHarianBalance', 'getAllKuotaKaryawan', 'getLeaves', 'getAllLeaves', 'getIzin', 'getAllIzin',
    'getSpk', 'getAllSpk', 'getSuratTugas', 'getAllSuratTugas', 'getAllOutOfRadiusReports', 'getOutOfRadiusReportsForApprover',
    'getAllOutOfWilayahReports', 'getOutOfWilayahReportsForUser', 'getSanggahanAbsensi', 'getAllSanggahanAbsensi',
    // Riwayat kepegawaian
    'getRiwayatGolongan', 'getRiwayatKaryawan', 'getRiwayatMutasi', 'getRiwayatPendidikan', 'getRiwayatKgb', 'getKgbPengajuanRiwayat', 'getKgbContext',
    // Slip gaji, telaah, permintaan
    'getSlipGajiPeriode', 'getSlipGajiList', 'getSlipGajiSaya', 'getTelaahContext', 'getKatalogBarangPermintaan'
]);
// Pemutus sirkuit: kalau backend baru gagal (mati/lambat), 60 detik berikutnya langsung ke Apps Script
// supaya karyawan tidak menunggu timeout berulang.
let _backendBaruMatiSampai = 0;

// [TAMBAHAN - optimasi jam sibuk] Aksi yang AMAN di-retry otomatis kalau
// gagal/timeout - HANYA aksi BACA (get*/check*/is*/validate*/verify*) plus
// login/reverseGeocode/previewLeaveDuration (menimpa/melihat data, tidak
// menduplikasi apa pun kalau diulang). Dicek lewat AWALAN NAMA aksi, bukan
// daftar hardcode satu-satu, supaya aksi baca baru yang ditambah nanti
// (asal masih ikut konvensi penamaan get*/check*/dst yang sudah konsisten
// dipakai di seluruh api.js ini) otomatis ikut ter-cover tanpa perlu ingat
// update daftar ini lagi.
//
// SENGAJA TIDAK dipakai untuk aksi yang MENULIS data (saveAttendance,
// submitSanggahanAbsensi, approveSpk, dst) - retry otomatis di situ
// berisiko bikin data DOBEL kalau permintaan PERTAMA sebenarnya sudah
// berhasil disimpan di server, cuma jawabannya yang terlambat/hilang di
// jalan sebelum sampai balik ke browser (bukan permintaannya yang gagal).
function _isRetryableAction(action) {
    return /^(get|check|is|validate|verify)/.test(action)
        || action === 'login'
        || action === 'reverseGeocode'
        || action === 'previewLeaveDuration';
}

// [TAMBAHAN - optimasi jam sibuk] Jeda sebelum percobaan ulang - naik
// bertahap (600ms, lalu ~1.2 detik) plus sedikit acak (jitter) supaya
// banyak HP yang gagal bersamaan (mis. semua absen di jam 07:30-08:10)
// tidak sama-sama mencoba lagi di detik yang PERSIS sama - itu justru bisa
// memperparah antrean di server Apps Script, bukan membantu.
function _retryDelay(attempt) {
    const base = 600 * Math.pow(2, attempt - 1);
    const jitter = Math.random() * 400;
    return new Promise(resolve => setTimeout(resolve, base + jitter));
}

// [TAMBAHAN - 24 September 2026 - optimasi jam sibuk] Beda dari
// _retryDelay() di atas (yang cuma jalan SETELAH suatu percobaan gagal),
// jeda acak ini sengaja dipasang SEBELUM percobaan PERTAMA, khusus untuk
// 'saveAttendance' (Masuk/Istirahat Keluar/Istirahat Masuk/Pulang).
//
// Alasannya: aksi ini yang paling rawan "serentak", karena jadwal shift
// yang sama membuat banyak karyawan menekan tombol yang sama di detik
// yang HAMPIR PERSIS sama (mis. semua menekan Istirahat Masuk begitu jam
// makan siang usai). Apps Script punya batas jumlah eksekusi yang boleh
// berjalan BERSAMAAN untuk SELURUH proyek (bukan cuma untuk absen) -
// kalau puluhan permintaan menghantam dalam waktu superpendek, slot itu
// penuh sesak sekaligus, dan bahkan permintaan yang TIDAK ADA
// hubungannya sama sekali (Login, buka menu lain) ikut kena antre.
//
// Jeda acak 0-2 detik di sini "menyebarkan" waktu pengiriman - HP yang
// tombolnya ditekan di detik yang sama persis akan mengirim
// permintaannya di waktu yang sedikit berbeda-beda, sehingga jumlah
// permintaan yang benar-benar menghantam server DI DETIK YANG SAMA jadi
// jauh lebih sedikit, walau totalnya tetap sama. Karyawan TIDAK akan
// merasakan bedanya di layar - tombolnya tetap aktif/nonaktif di jam
// yang PERSIS sama seperti sebelumnya (jeda ini terjadi SETELAH klik,
// sebelum permintaan benar-benar dikirim), paling lama nambah 2 detik
// sebelum muncul konfirmasi "berhasil".
//
// SENGAJA HANYA untuk 'saveAttendance' - aksi lain (Login, buka halaman,
// dst) tidak diberi jeda ini sama sekali, supaya tidak membuat aplikasi
// terasa lambat untuk hal-hal yang memang tidak rawan serentak seperti
// ini.
// [PERCEPATAN 28 Des 2026] Jeda acak 0-2 detik di atas TETAP ADA (perlindungan lonjakan serentak tidak berkurang),
// tetapi sekarang dihitung sejak KAMERA VERIFIKASI DIBUKA (face-recognition.js init() memanggil
// _burstSpreadSiapkan()), jadi jeda itu berjalan bersamaan dengan proses scan wajah. Saat simpan benar-benar dikirim,
// jeda biasanya sudah habis -> karyawan tidak menunggu tambahan. Alur lain yang tidak melewati kamera (mis. sinkron
// antrean offline) tetap memakai jeda penuh dari saat dikirim, persis seperti sebelumnya.
let _saveBoleh = 0;      // waktu paling cepat simpan boleh dikirim (epoch ms)
let _saveDisiapkan = 0;  // kapan jeda disiapkan; lewat 3 menit dianggap basi
function _burstSpreadSiapkan() {
    _saveDisiapkan = Date.now();
    _saveBoleh = _saveDisiapkan + Math.random() * 2000;
}
function _burstSpreadDelay(action) {
    if (action !== 'saveAttendance') return Promise.resolve();
    let delayMs;
    if (_saveBoleh && Date.now() - _saveDisiapkan < 180000) {
        delayMs = Math.max(0, _saveBoleh - Date.now()); // sisa jeda yang belum terlewati selama verifikasi
    } else {
        delayMs = Math.random() * 2000; // tidak lewat kamera: jeda penuh seperti semula
    }
    _saveBoleh = 0;
    return new Promise(resolve => setTimeout(resolve, delayMs));
}

const api = {

    // ========== SERVER TIME (anti-akal jam HP) ==========
    // [TAMBAHAN 8 Okt 2026] Pembantu umum untuk route Worker yang TIDAK butuh
    // sesi (data publik / jam server). Return objek JSON jawaban Worker, atau
    // null kalau Worker tidak terjangkau/timeout (pemanggil jatuh balik ke
    // Apps Script seperti sebelumnya).
    async _publicViaWorker(path, payload, timeoutMs) {
        if (!SESSION_WORKER_URL) return null;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetch(SESSION_WORKER_URL.replace(/\/+$/, '') + path, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify(payload || {}),
                signal: controller.signal
            });
            return await res.json();
        } catch (e) {
            return null;
        } finally {
            clearTimeout(timeoutId);
        }
    },

    // [TAMBAHAN 8 Okt 2026] Jam server dari Cloudflare Worker dulu (tidak antre
    // di Apps Script); gagal -> Apps Script persis seperti sebelumnya. Waktu
    // tempuh jaringan dikompensasi setengah RTT supaya jam akurat.
    async getServerTime() {
        const t0 = performance.now();
        const fast = await this._publicViaWorker('/server-time', {}, 3000);
        if (fast && fast.success === true && fast.data && typeof fast.data.timestamp === 'number') {
            fast.data.timestamp += (performance.now() - t0) / 2;
            return fast;
        }
        return this.request('getServerTime', {});
    },

    // Identitas sesi pengguna yang sedang login (kosong kalau belum login).
    // Tahap uji: true bila daftar BACKEND_BARU_AKUN kosong (semua akun) atau id akun yang login ada di dalamnya.
    _akunBackendBaru() {
        if (!BACKEND_BARU_AKUN.length) return true;
        try {
            const u = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
            return !!(u && BACKEND_BARU_AKUN.includes(String(u.id)));
        } catch (e) { return false; }
    },

    _sesiBackendBaru() {
        try {
            const u = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
            return u && u.sessionToken ? { authUserId: u.id, authRole: u.role, sessionToken: u.sessionToken } : {};
        } catch (e) { return {}; }
    },

    // [TAMBAHAN 18 Nov 2026] Coba backend baru. Mengembalikan objek jawaban HANYA kalau success:true;
    // selain itu null (pemanggil lanjut ke Apps Script).
    async _viaBackendBaru(action, data) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        try {
            const res = await fetch(BACKEND_BARU_URL.replace(/\/+$/, '') + '/', {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                // Sertakan identitas sesi untuk backend baru (Apps Script tidak butuh, jadi tidak diubah).
                body: JSON.stringify({ action, ...this._sesiBackendBaru(), ...data }),
                signal: controller.signal
            });
            if (!res.ok) { _backendBaruMatiSampai = Date.now() + 60000; return null; }
            const json = await res.json();
            if (json && json.success === true) return json;
            return null; // galat logika (mis. sesi tidak valid): biar Apps Script yang menjawab resmi
        } catch (e) {
            _backendBaruMatiSampai = Date.now() + 60000;
            return null;
        } finally {
            clearTimeout(timeoutId);
        }
    },

    // ========== CORE REQUEST ==========

    async request(action, data = {}) {
        // Jika API_BASE_URL kosong, gunakan localStorage fallback
        if (!API_BASE_URL) {
            return this._localFallback(action, data);
        }

        // [TAMBAHAN - 24 September 2026] Lihat penjelasan lengkap di
        // _burstSpreadDelay() di atas - cuma berlaku untuk saveAttendance,
        // aksi lain langsung lanjut seperti biasa (delay-nya 0).
        await _burstSpreadDelay(action);

        // [TAMBAHAN 18 Nov 2026] Aksi baca yang sudah terbukti cocok dicoba ke backend baru dulu.
        if (BACKEND_BARU_MODE === 'on' && BACKEND_BARU_URL && BACKEND_BARU_AKSI.has(action) && Date.now() >= _backendBaruMatiSampai && this._akunBackendBaru()) {
            const cepat = await this._viaBackendBaru(action, data);
            if (cepat) return cepat;
        }

        // [TAMBAHAN - optimasi jam sibuk] Aksi baca dicoba maks 3x (1
        // percobaan awal + 2 retry) sebelum benar-benar menyerah; aksi yang
        // menulis data TETAP 1x percobaan saja seperti sebelumnya (lihat
        // _isRetryableAction() di atas untuk alasannya).
        const maxAttempts = _isRetryableAction(action) ? 3 : 1;
        let lastReason = 'offline';

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            // [TAMBAHAN] Batas waktu tunggu (timeout) untuk koneksi yang LAMBAT
            // (bukan cuma yang benar-benar putus) - sebelumnya kalau internet
            // lelet, fetch() ini bisa menggantung TANPA BATAS, tombol Login
            // (atau proses lain) jadi macet di posisi "loading" selamanya tanpa
            // pesan apa pun ke user. Sekarang dibatasi 20 detik - kalau lewat,
            // dianggap "koneksi lambat" (dibedakan dari "tidak ada koneksi sama
            // sekali" lewat reason di bawah, supaya pesannya ke user bisa lebih
            // tepat/tidak membingungkan).
            const controller = new AbortController();
            // [TAMBAHAN 21 Des 2026] Kirim Permintaan Barang bisa lebih lama (foto + tanda tangan): batas 60 detik,
            // supaya tidak tampil error padahal server masih menyimpan (penyebab permintaan ganda).
            const timeoutMs = (action === 'buatPermintaanBarang' || action === 'ajukanUlangPermintaanBarang') ? 60000 : 20000;
            const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

            try {
                const response = await fetch(API_BASE_URL, {
                    method: 'POST',
                    redirect: 'follow',
                    headers: { 'Content-Type': 'text/plain' },
                    body: JSON.stringify({ action, ...data }),
                    signal: controller.signal
                });

                const text = await response.text();
                try {
                    return JSON.parse(text);
                } catch (e) {
                    // [TAMBAHAN] Respons yang tidak bisa di-parse sebagai JSON
                    // biasanya halaman error dari Apps Script sendiri (mis.
                    // server lagi penuh/kuota eksekusi bersamaan kelampaui di
                    // jam sibuk) - bukan salah data yang dikirim, jadi layak
                    // dicoba ulang untuk aksi baca, sama seperti timeout.
                    console.error('Failed to parse response:', text.substring(0, 200));
                    if (attempt < maxAttempts) { await _retryDelay(attempt); continue; }
                    return { success: false, error: 'Invalid response from server' };
                }
            } catch (error) {
                console.error('API Error:', error);
                // 'AbortError' = timeout 20 detik kelewat (koneksi lambat),
                // selain itu = fetch gagal total (tidak ada koneksi/DNS/dst).
                lastReason = error && error.name === 'AbortError' ? 'timeout' : 'offline';
                if (attempt < maxAttempts) { await _retryDelay(attempt); continue; }
            } finally {
                clearTimeout(timeoutId);
            }
        }

        // Semua percobaan gagal (atau memang aksi ini tidak di-retry sama
        // sekali) - fallback ke localStorage seperti sebelumnya.
        return this._localFallback(action, data, lastReason);
    },

    // ========== AUTH ==========

    async login(username, password, credentialId) {
    if (!API_BASE_URL) {
        return this._localLogin(username, password);
    }
    // Jalur cepat lewat Cloudflare Worker (tidak memakai slot eksekusi Apps
    // Script - lihat catatan di validateSession di bawah). Worker cuma
    // boleh menjawab "ok: true" kalau akun+password-nya cocok di D1. Kalau
    // jawabannya apa pun selain itu (akun belum ter-sync, password beda,
    // Worker error/timeout), tetap login lewat Apps Script seperti biasa -
    // jadi hasil login TIDAK PERNAH ditentukan Worker sendirian.
    if (SESSION_WORKER_URL) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        try {
            const res = await fetch(SESSION_WORKER_URL.replace(/\/+$/, '') + '/login', {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify({ username, password }),
                signal: controller.signal
            });
            const json = await res.json();
            if (json && json.ok === true && json.data) {
                return { success: true, data: json.data };
            }
        } catch (e) {
            // Worker tidak terjangkau -> lanjut ke Apps Script di bawah
        } finally {
            clearTimeout(timeoutId);
        }
    }
    // credentialId (opsional) = login sidik jari, dipakai server supaya blokir 3x-salah tidak berlaku untuk sidik jari.
    return this.request('login', credentialId ? { username, password, credentialId } : { username, password });
},

    // Cek berkala apakah sesi login perangkat ini masih yang paling baru
    // untuk akun ini (dipakai untuk fitur "1 perangkat saja" - lihat
    // auth.js startSessionWatcher). Tidak ada mode localStorage untuk ini
    // karena fitur ini memang cuma relevan kalau ada backend nyata.
    async validateSession(userId, role, sessionToken) {
        if (!API_BASE_URL) {
            return { success: true, data: { valid: true } };
        }
        // Jalur cepat lewat Cloudflare Worker (tidak memakai slot eksekusi Apps
        // Script). Worker cuma boleh menjawab "valid". Kalau jawabannya apa pun
        // selain itu (beda token, belum terdaftar, Worker error/timeout), tetap
        // konfirmasi ke Apps Script seperti sebelumnya - jadi keputusan logout
        // paksa TIDAK PERNAH diambil dari Worker saja.
        if (SESSION_WORKER_URL) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 5000);
            try {
                const res = await fetch(SESSION_WORKER_URL.replace(/\/+$/, '') + '/validate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'text/plain' },
                    body: JSON.stringify({ userId, role, sessionToken }),
                    signal: controller.signal
                });
                const json = await res.json();
                if (json && json.valid === true) {
                    return { success: true, data: { valid: true } };
                }
            } catch (e) {
                // Worker tidak terjangkau -> lanjut ke Apps Script di bawah
            } finally {
                clearTimeout(timeoutId);
            }
        }
        return this.request('validateSession', { userId, role, sessionToken });
    },

    // ========== LOGIN SIDIK JARI (WebAuthn) — TAMBAHAN ==========
    // Tidak ada mode localStorage fallback untuk fitur ini karena daftar
    // perangkat memang cuma relevan kalau ada backend nyata.
    async getBiometricDevices(userId, role) {
        if (!API_BASE_URL) return { success: true, data: [] };
        return this.request('getBiometricDevices', { userId, role });
    },

    async registerBiometricDevice(userId, role, deviceLabel, credentialId) {
        if (!API_BASE_URL) return { success: false, error: 'Backend tidak aktif' };
        return this.request('registerBiometricDevice', { userId, role, deviceLabel, credentialId });
    },

    async removeBiometricDevice(userId, role, deviceId) {
        if (!API_BASE_URL) return { success: false, error: 'Backend tidak aktif' };
        return this.request('removeBiometricDevice', { userId, role, deviceId });
    },

    // Cek apakah credentialId di perangkat ini MASIH terdaftar di server
    // (dipakai loginWithBiometric() supaya perangkat yang tergusur batas
    // maksimal atau dihapus manual dari Edit Profil benar-benar tidak bisa
    // login sidik jari lagi, bukan cuma hilang dari tampilan daftar).
    async isBiometricDeviceRegistered(userId, role, credentialId) {
        if (!API_BASE_URL) return { success: true, data: { registered: true } };
        // Jalur cepat lewat Cloudflare Worker (D1). Worker cuma boleh menjawab
        // "terdaftar". Kalau jawabannya apa pun selain itu (tidak ketemu,
        // belum ter-sync, Worker error/timeout), tetap tanya Apps Script
        // seperti sebelumnya - keputusan "perangkat tidak aktif" TIDAK PERNAH
        // diambil dari Worker saja.
        if (SESSION_WORKER_URL) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3000);
            try {
                const res = await fetch(SESSION_WORKER_URL.replace(/\/+$/, '') + '/biometric-check', {
                    method: 'POST',
                    headers: { 'Content-Type': 'text/plain' },
                    body: JSON.stringify({ userId, role, credentialId }),
                    signal: controller.signal
                });
                const json = await res.json();
                if (json && json.registered === true) {
                    return { success: true, data: { registered: true } };
                }
            } catch (e) {
                // Worker tidak terjangkau -> lanjut ke Apps Script di bawah
            } finally {
                clearTimeout(timeoutId);
            }
        }
        return this.request('isBiometricDeviceRegistered', { userId, role, credentialId });
    },

    // Cek ulang password TANPA memicu login baru (jadi sessionToken "1
    // perangkat saja" milik sesi yang sedang aktif tidak ikut berubah) -
    // dipakai sebelum mengaktifkan sidik jari dari menu Edit Profil.
    async verifyPassword(userId, role, password) {
        if (!API_BASE_URL) return { success: false, error: 'Backend tidak aktif' };
        return this.request('verifyPasswordOnly', { userId, role, password });
    },

    // ========== NOTIFIKASI HP (Firebase Cloud Messaging) — TAMBAHAN ==========
    async savePushToken(userId, token, device) {
        if (!API_BASE_URL) return { success: false, error: 'Backend tidak aktif' };
        return this.request('savePushToken', { userId, token, device });
    },

    async deletePushToken(token) {
        if (!API_BASE_URL) return { success: false, error: 'Backend tidak aktif' };
        return this.request('deletePushToken', { token });
    },

    async testPush(userId) {
        if (!API_BASE_URL) return { success: false, error: 'Backend tidak aktif' };
        return this.request('testPush', { userId });
    },

    async changePassword(userId, oldPassword, newPassword) {
        if (!API_BASE_URL) {
            return { success: true, data: { message: 'Password changed (local)' } };
        }
        return this.request('changePassword', { userId, oldPassword, newPassword });
    },

    async getEmployeeProfile(userId) {
        if (!API_BASE_URL) {
            return { success: true, data: {} };
        }
        return this.request('getEmployeeProfile', { userId });
    },

    // ========== ATTENDANCE ==========

    async checkAttendanceAccess(userId) {
        return this.request('checkAttendanceAccess', { userId });
    },

    // [TAMBAHAN 7 Okt 2026] Return objek hasil kalau Worker menjawab sukses,
    // selain itu null (pemanggil jatuh balik ke Apps Script).
    async _getAttendanceViaWorker(userId, months) {
        if (!SESSION_WORKER_URL) return null;
        const u = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
        if (!u || !u.sessionToken) return null;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        try {
            const res = await fetch(SESSION_WORKER_URL.replace(/\/+$/, '') + '/attendance-history', {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify({ userId, months, authUserId: u.id, authRole: u.role, sessionToken: u.sessionToken }),
                signal: controller.signal
            });
            const json = await res.json();
            if (json && json.success === true && Array.isArray(json.data)) return json;
        } catch (e) {
            // Worker tidak terjangkau -> Apps Script
        } finally {
            clearTimeout(timeoutId);
        }
        return null;
    },

    // [TAMBAHAN 7 Okt 2026] Baca daftar Izin / Laporan Luar Wilayah milik 1
    // karyawan dari cermin D1 lewat Cloudflare Worker (tanpa slot Apps Script).
    // path: '/izin-list' atau '/oow-list'. Return objek {success:true, data:[...]}
    // kalau Worker menjawab sukses, selain itu null (pemanggil jatuh balik ke
    // Apps Script seperti sebelumnya) - sama polanya dengan _getAttendanceViaWorker().
    async _listViaWorker(path, userId) {
        if (!SESSION_WORKER_URL) return null;
        const u = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
        if (!u || !u.sessionToken) return null;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 6000);
        try {
            const res = await fetch(SESSION_WORKER_URL.replace(/\/+$/, '') + path, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify({ userId, authUserId: u.id, authRole: u.role, sessionToken: u.sessionToken }),
                signal: controller.signal
            });
            const json = await res.json();
            if (json && json.success === true && Array.isArray(json.data)) return json;
        } catch (e) {
            // Worker tidak terjangkau -> Apps Script
        } finally {
            clearTimeout(timeoutId);
        }
        return null;
    },

    async getAttendance(userId, months = 6) {
        // months = 6 (default): hanya 6 bulan terakhir. Kirim 0 untuk seluruh histori.
        if (!API_BASE_URL) {
            const all = storage.get('attendance', []);
            return { success: true, data: all };
        }
        // OPTIMASI KUOTA FIRESTORE (28 September 2026): Dashboard dan Riwayat
        // Absensi sama-sama memanggil ini di sesi yang sama (2x baca penuh
        // riwayat). Panggilan kedua dalam 45 detik ikut hasil yang pertama.
        // Dikosongkan otomatis setelah saveAttendance().
        this._attHistMemo = this._attHistMemo || {};
        const memoKey = String(userId) + '|' + months;
        const memo = this._attHistMemo[memoKey];
        if (memo && Date.now() - memo.t < 45000) {
            return memo.p.then(r => (r && r.success && Array.isArray(r.data)) ? { ...r, data: r.data.slice() } : r);
        }
        // [TAMBAHAN 7 Okt 2026] Coba Cloudflare Worker dulu (baca langsung dari
        // Supabase, tanpa slot Apps Script). Gagal/ditolak/timeout -> otomatis
        // jatuh balik ke Apps Script persis seperti sebelumnya.
        const p = this._getAttendanceViaWorker(userId, months)
            .then(r => r || this.request('getAttendance', { userId, months }));
        this._attHistMemo[memoKey] = { t: Date.now(), p };
        p.then(r => { if (!r || !r.success) delete this._attHistMemo[memoKey]; })
         .catch(() => { delete this._attHistMemo[memoKey]; });
        return p.then(r => (r && r.success && Array.isArray(r.data)) ? { ...r, data: r.data.slice() } : r);
    },

    async getTodayAttendance(userId) {
        if (!API_BASE_URL) {
            const today = dateTime.getLocalDate();
            const all = storage.get('attendance', []);
            const todayRecord = all.find(a => a.date === today);
            return {
                success: true,
                data: todayRecord || {
                    date: today, shift: 'Pagi', clockIn: null, clockOut: null,
                    breakStart: null, breakEnd: null, overtimeStart: null, status: 'waiting'
                }
            };
        }
        return this.request('getTodayAttendance', { userId });
    },

    // [TAMBAHAN - optimasi jam sibuk] Endpoint gabungan checkAttendanceAccess
    // + getTodayAttendance + badge SPPD/Sanggahan Absensi/SPK - dipakai
    // absensi.js init() sebagai PENGGANTI 4-5 request terpisah. Mode
    // localStorage (API_BASE_URL kosong) tidak butuh optimasi ini sama
    // sekali (semuanya lokal, tidak ada kuota server) - cukup gabungkan
    // hasil checkAttendanceAccess()/getTodayAttendance() versi
    // localStorage yang SUDAH ADA di atas, tanpa endpoint baru di backend.
    // [TAMBAHAN 8 Okt 2026] Jawaban Worker untuk /absensi-page-data. Mengembalikan
    // objek JSON apa adanya ({success:true,...} atau {success:false,fallback:true,reason})
    // atau null kalau Worker tidak terjangkau/lambat.
    async _pageDataViaWorker(userId) {
        if (!SESSION_WORKER_URL) return null;
        const u = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
        if (!u || !u.sessionToken) return null;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        try {
            const res = await fetch(SESSION_WORKER_URL.replace(/\/+$/, '') + '/absensi-page-data', {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify({ userId, authUserId: u.id, authRole: u.role, sessionToken: u.sessionToken }),
                signal: controller.signal
            });
            return await res.json();
        } catch (e) {
            return null;
        } finally {
            clearTimeout(timeoutId);
        }
    },

    _stableForCompare(v) {
        if (Array.isArray(v)) return v.map((x) => this._stableForCompare(x));
        if (v && typeof v === 'object') {
            const o = {};
            Object.keys(v).sort().forEach((k) => { if (v[k] !== undefined) o[k] = this._stableForCompare(v[k]); });
            return o;
        }
        return v;
    },

    // Mode bayangan: bandingkan hasil Apps Script (gas) dengan Worker, kirim
    // laporannya ke D1 (cocok & fallback disampel 20%, BEDA selalu, maks 5/sesi).
    async _reportShadow(userId, gas, worker) {
        try {
            if (!gas || gas.success !== true || !gas.data) return;
            const u = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
            if (!u || !u.sessionToken) return;

            let kind, detail = '';
            if (!worker) {
                kind = 'fallback'; detail = 'tidak-ada-respons';
            } else if (worker.success !== true) {
                kind = 'fallback'; detail = String(worker.reason || '');
            } else {
                const parts = ['access', 'accessError', 'today', 'todayError', 'pending'];
                const diffKeys = parts.filter((k) =>
                    JSON.stringify(this._stableForCompare(gas.data[k])) !== JSON.stringify(this._stableForCompare(worker.data[k])));
                if (!diffKeys.length) {
                    kind = 'match';
                } else {
                    kind = 'diff';
                    detail = 'beda:' + diffKeys.join(',') + ' | ' + JSON.stringify({ gas: gas.data, worker: worker.data, wmeta: worker.meta });
                    console.warn('[SHADOW] Worker BEDA dari Apps Script pada:', diffKeys, { gas: gas.data, worker: worker.data });
                }
            }

            if (kind === 'diff') {
                let n = 0;
                try { n = parseInt(sessionStorage.getItem('shadow_diff_count') || '0', 10); sessionStorage.setItem('shadow_diff_count', String(n + 1)); } catch (e) { /* abaikan */ }
                if (n >= 5) return;
            } else if (Math.random() > 0.2) {
                return;
            }

            fetch(SESSION_WORKER_URL.replace(/\/+$/, '') + '/shadow-report', {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify({ userId, authUserId: u.id, authRole: u.role, sessionToken: u.sessionToken, kind, detail }),
                keepalive: true
            }).catch(() => {});
        } catch (e) {
            // mode bayangan tidak boleh mengganggu apa pun
        }
    },

    async getAbsensiPageData(userId) {
        if (!API_BASE_URL) {
            const access = await this.checkAttendanceAccess(userId);
            const today = await this.getTodayAttendance(userId);
            return {
                success: true,
                data: {
                    access: access.success ? access.data : null,
                    accessError: access.success ? null : (access.error || null),
                    today: today.success ? today.data : null,
                    todayError: today.success ? null : (today.error || null),
                    pending: { suratTugas: 0, sanggahanAbsensi: 0, spk: 0 }
                }
            };
        }
        const mode = (typeof ABSENSI_PAGE_DATA_MODE === 'string') ? ABSENSI_PAGE_DATA_MODE : 'off';

        if (mode === 'worker') {
            const fast = await this._pageDataViaWorker(userId);
            if (fast && fast.success === true && fast.data) return fast;
            return this.request('getAbsensiPageData', { userId });
        }

        if (mode === 'shadow') {
            // Worker jalan PARALEL, hasilnya hanya dibandingkan - tampilan tetap dari Apps Script.
            const workerPromise = this._pageDataViaWorker(userId);
            const gas = await this.request('getAbsensiPageData', { userId });
            workerPromise.then((w) => this._reportShadow(userId, gas, w)).catch(() => {});
            return gas;
        }

        return this.request('getAbsensiPageData', { userId });
    },

    async reverseGeocode(lat, lng) {
        if (!API_BASE_URL) {
            return { success: false, error: 'Reverse geocode butuh koneksi backend' };
        }
        return this.request('reverseGeocode', { lat, lng });
    },

    async saveAttendance(data) {
        if (!API_BASE_URL) {
            const all = storage.get('attendance', []);
            const idx = all.findIndex(a => a.date === data.date);
            if (idx >= 0) { all[idx] = data; } else { all.unshift(data); }
            storage.set('attendance', all);
            return { success: true, data: data };
        }
        const saveResult = await this.request('saveAttendance', data);
        this._attHistMemo = {}; // riwayat berubah -> buang memo getAttendance()
        return saveResult;
    },

    async getAllAttendance() {
        if (!API_BASE_URL) {
            return { success: true, data: storage.get('attendance', []) };
        }
        return this.request('getAllAttendance');
    },

    // PERBAIKAN PERFORMA (24 September 2026): versi RINGAN dari
    // getAllAttendance() khusus Admin Dashboard - cuma 30 hari terakhir
    // (semua karyawan), bukan seluruh histori. Pakai ini, BUKAN
    // getAllAttendance(), untuk widget yang memang cuma butuh beberapa
    // hari/minggu terakhir (lihat admin-dashboard.js).
    async getDashboardAttendance() {
        if (!API_BASE_URL) {
            const cutoff = new Date();
            cutoff.setDate(cutoff.getDate() - 30);
            const cutoffStr = cutoff.toISOString().split('T')[0];
            return { success: true, data: storage.get('attendance', []).filter(a => a.date >= cutoffStr) };
        }
        return this.request('getDashboardAttendance');
    },

    // PERBAIKAN PERFORMA (24 September 2026): versi TERBATAS RENTANG dari
    // getAllAttendance() khusus Rekap Absensi admin - `dateFrom`/`dateTo`
    // boleh salah satu dikosongkan (lihat _attendanceFetchRange() di
    // admin-reports.js untuk cara rentangnya dihitung dari filter
    // Bulan/Dari-Sampai Tanggal). Kalau KEDUANYA kosong, panggil
    // getAllAttendance() saja (kasus "Semua Bulan") - jangan panggil
    // fungsi ini dengan dua-duanya kosong.
    async getAttendanceReports(dateFrom, dateTo) {
        if (!API_BASE_URL) {
            return {
                success: true,
                data: storage.get('attendance', []).filter(a =>
                    (!dateFrom || a.date >= dateFrom) && (!dateTo || a.date <= dateTo)
                )
            };
        }
        return this.request('getAttendanceReports', { dateFrom: dateFrom || '', dateTo: dateTo || '' });
    },

    // [TAMBAHAN 21 Desember 2026] Tanggal WAJIB absen tiap karyawan menurut jadwal (lihat Rekapjadwal.gs) -
    // dipakai Rekap Absensi admin untuk menandai hari tanpa absen sebagai Tidak Hadir.
    async getJadwalWajibRekap(dateFrom, dateTo) {
        if (!API_BASE_URL) return { success: true, data: { byUser: {} } };
        return this.request('getJadwalWajibRekap', { dateFrom: dateFrom || '', dateTo: dateTo || '' });
    },

    // Versi RINGAN dari getAllAttendance() - cuma baris HARI INI (semua
    // karyawan). Pakai ini, BUKAN getAllAttendance(), kalau yang dibutuhkan
    // memang cuma status hari ini (lihat dashboard.js renderTeamAttendance).
    //
    // PERBAIKAN BUG (2026-08-20): SEBELUMNYA method ini juga bernama
    // `getTodayAttendance` (sama persis dengan versi PER-USER di atas,
    // `getTodayAttendance(userId)`) - karena object literal JS, definisi
    // yang paling BAWAH menimpa yang di atas, jadi `api.getTodayAttendance`
    // yang beneran jalan cuma versi TANPA ARGUMEN ini. Akibatnya
    // absensi.js -> loadTodayAttendance() (yang manggil
    // `api.getTodayAttendance(effectiveId)`, mengharap versi per-user)
    // ikut kepakai versi ini juga dan userId-nya KE-ABAIKAN begitu saja -
    // request ke backend jadi tanpa userId, backend balas gagal, dan
    // this.attendanceData jadi {} (kosong, termasuk field `date`-nya).
    // Begitu user coba absen, payload yang terkirim ke saveAttendance
    // kehilangan `date` sehingga backend menolak dengan pesan "userId and
    // date are required" - absen kelihatan tidak pernah tersimpan.
    // Diganti nama jadi getTodayAttendanceAll() supaya tidak lagi
    // tabrakan nama dengan getTodayAttendance(userId) di atas. Lihat juga
    // pembaruan pemanggil di dashboard.js dan case di Code.gs.
    async getTodayAttendanceAll() {
        if (!API_BASE_URL) {
            const todayStr = new Date().toISOString().split('T')[0];
            return { success: true, data: storage.get('attendance', []).filter(a => a.date === todayStr) };
        }
        return this.request('getTodayAttendanceAll');
    },

    // Sama seperti getTodayAttendance() tapi dipersempit lagi ke 1 userId -
    // dipakai notifications.js untuk cek sesi absen yang sudah/belum diisi
    // hari ini, tanpa perlu ikut download riwayat SEMUA karyawan.
    async getTodayAttendanceForUser(userId) {
        if (!API_BASE_URL) {
            const todayStr = new Date().toISOString().split('T')[0];
            return { success: true, data: storage.get('attendance', []).filter(a => a.date === todayStr && String(a.userId) === String(userId)) };
        }
        return this.request('getTodayAttendanceForUser', { userId });
    },

    async submitOutOfRadiusReport(data) {
        return this.request('submitOutOfRadiusReport', data);
    },
    async getOutOfRadiusReportsForApprover(approverId) {
        return this.request('getOutOfRadiusReportsForApprover', { approverId });
    },
    async getAllOutOfRadiusReports() {
        return this.request('getAllOutOfRadiusReports');
    },
    async approveOutOfRadiusReport(id, approver) {
        return this.request('approveOutOfRadiusReport', { id, approver });
    },
    async rejectOutOfRadiusReport(id, approver, catatan) {
        return this.request('rejectOutOfRadiusReport', { id, approver, catatan });
    },
    async submitOutOfWilayahReport(data) {
        return this.request('submitOutOfWilayahReport', data);
    },
    async getAllOutOfWilayahReports() {
        return this.request('getAllOutOfWilayahReports');
    },
    async getOutOfWilayahReportsForUser(userId) {
        // [TAMBAHAN 7 Okt 2026] Worker/D1 dulu, gagal -> Apps Script seperti semula.
        const fast = await this._listViaWorker('/oow-list', userId);
        return fast || this.request('getOutOfWilayahReportsForUser', { userId });
    },

    async submitSuratTugas(data) {
        return this.request('submitSuratTugas', data);
    },
    async getSuratTugas(userId) {
        return this.request('getSuratTugas', { userId });
    },
    async getAllSuratTugas() {
        return this.request('getAllSuratTugas');
    },
    async approveSuratTugas(id, approver, catatan) {
        return this.request('approveSuratTugas', { id, approver, catatan });
    },
    async rejectSuratTugas(id, approver, catatan) {
        return this.request('rejectSuratTugas', { id, approver, catatan });
    },

    // PENAMBAHAN (2026-09-09): SPK (Surat Perintah Kerja)
    async submitSpk(data) {
        return this.request('submitSpk', data);
    },
    async getSpk(userId) {
        return this.request('getSpk', { userId });
    },
    async getAllSpk() {
        return this.request('getAllSpk');
    },
    async approveSpk(id, approver, catatan) {
        return this.request('approveSpk', { id, approver, catatan });
    },
    async rejectSpk(id, approver, catatan) {
        return this.request('rejectSpk', { id, approver, catatan });
    },

    // ---- Sanggahan Absensi ----
    async getAttendanceSessionsForDate(userId, date) {
        return this.request('getAttendanceSessionsForDate', { userId, date });
    },
    // DP3 - Daftar Penilaian Pelaksanaan Pekerjaan (lihat Dp3.gs & js/dp3.js)
    async getDp3Data(userId, tahun) {
        return this.request('getDp3Data', { userId, tahun });
    },
    async saveDp3(data) {
        return this.request('saveDp3', data);
    },
    async saveDp3Ttd(data) {
        return this.request('saveDp3Ttd', data);
    },
    async submitSanggahanAbsensi(data) {
        return this.request('submitSanggahanAbsensi', data);
    },
    async getSanggahanAbsensi(userId) {
        return this.request('getSanggahanAbsensi', { userId });
    },
    async getAllSanggahanAbsensi() {
        return this.request('getAllSanggahanAbsensi');
    },
    async approveSanggahanAbsensi(id, approver, catatan) {
        return this.request('approveSanggahanAbsensi', { id, approver, catatan });
    },
    async rejectSanggahanAbsensi(id, approver, catatan) {
        return this.request('rejectSanggahanAbsensi', { id, approver, catatan });
    },
    // [TAMBAHAN 2026-11-10] Absen ulang setelah sanggahan ditolak (lihat reAbsenSanggahanAbsensi() di Sanggahanabsensi.gs)
    async getSanggahanReAbsen(userId) {
        return this.request('getSanggahanReAbsen', { userId });
    },
    async reAbsenSanggahanAbsensi(data) {
        return this.request('reAbsenSanggahanAbsensi', data);
    },

    // ========== LEAVES (CUTI) ==========

    async getLeaves(userId) {
        if (!API_BASE_URL) {
            return { success: true, data: storage.get('leaves', []) };
        }
        return this.request('getLeaves', { userId });
    },

    async submitLeave(data) {
        if (!API_BASE_URL) {
            const all = storage.get('leaves', []);
            data.id = Date.now();
            data.status = 'pending';
            data.appliedAt = new Date().toISOString();
            all.unshift(data);
            storage.set('leaves', all);
            return { success: true, data: data };
        }
        return this.request('submitLeave', data);
    },

    // Batalkan pengajuan cuti milik sendiri - boleh selama belum final
    // (lihat CANCELABLE_LEAVE_STATUSES di cancelLeaveData() di Leave.gs).
    // catatan (alasan pembatalan) wajib diisi - ditolak backend kalau kosong.
    async cancelLeave(id, userId, catatan) {
        if (!API_BASE_URL) {
            const all = storage.get('leaves', []);
            const leave = all.find(l => l.id === id);
            if (leave) {
                leave.status = 'cancelled';
                leave.cancelledAt = new Date().toISOString();
                leave.cancelledNote = catatan;
                storage.set('leaves', all);
            }
            return { success: true, data: leave || { id } };
        }
        return this.request('cancelLeave', { id, userId, catatan });
    },

    // Preview durasi cuti (hari kerja - Sabtu/Minggu/tanggal merah nasional
    // dikecualikan) SEBELUM submit, supaya angka yang tampil di form sudah
    // sama persis dengan yang nanti benar-benar dipotong dari kuota. Tidak
    // ada mode localStorage fallback (tanpa backend, cuma dipakai fallback
    // hitung mentah di cuti.js langsung).
    async previewLeaveDuration(startDate, endDate, userId) {
        if (!API_BASE_URL) return { success: false, error: 'Backend tidak aktif' };
        return this.request('previewLeaveDuration', { startDate, endDate, userId });
    },

    async approveLeave(id, approver, catatan, paraf) {
        if (!API_BASE_URL) {
            const all = storage.get('leaves', []);
            const leave = all.find(l => l.id === id);
            if (leave) {
                if (approver?.role === 'manager') {
                    leave.status = 'manager_approved';
                    leave.managerName = approver.name; leave.managerNik = approver.nik;
                } else {
                    leave.status = 'approved';
                    leave.directorName = approver?.name; leave.directorNik = approver?.nik;
                }
                storage.set('leaves', all);
            }
            return { success: true, data: leave };
        }
        return this.request('approveLeave', { id, approver, catatan, paraf: paraf || null });
    },

    async rejectLeave(id, approver, catatan) {
        if (!API_BASE_URL) {
            const all = storage.get('leaves', []);
            const leave = all.find(l => l.id === id);
            if (leave) { leave.status = 'rejected'; storage.set('leaves', all); }
            return { success: true, data: leave };
        }
        return this.request('rejectLeave', { id, approver, catatan });
    },

    // Direktur menunda keputusan (bukan setuju, bukan tolak) - dengan catatan
    // dan tanggal "Sampai dengan Tanggal ..."
    async postponeLeave(id, approver, catatan, tundaSampai) {
        if (!API_BASE_URL) {
            const all = storage.get('leaves', []);
            const leave = all.find(l => l.id === id);
            if (leave) { leave.status = 'ditunda'; storage.set('leaves', all); }
            return { success: true, data: leave };
        }
        return this.request('postponeLeave', { id, approver, catatan, tundaSampai });
    },

    async getAllLeaves() {
        if (!API_BASE_URL) {
            return { success: true, data: storage.get('leaves', []) };
        }
        return this.request('getAllLeaves');
    },

    // Sisa kuota Cuti Tahunan (dihitung server-side dari total cuti tahunan
    // yang sudah disetujui tahun berjalan)
    // Kuota Cuti & Izin Harian SEMUA karyawan sekaligus (badge di Rekap Absensi)
    async getAllKuotaKaryawan() {
        if (!API_BASE_URL) return { success: true, data: { tahun: new Date().getFullYear(), kuota: {} } };
        return this.request('getAllKuotaKaryawan', {});
    },

    async getLeaveBalance(userId) {
        if (!API_BASE_URL) {
            return { success: true, data: { tahun: new Date().getFullYear(), kuota: 12, terpakai: 0, sisa: 12 } };
        }
        return this.request('getLeaveBalance', { userId });
    },

    // Daftar tanggal merah nasional 1 tahun penuh ({ 'yyyy-MM-dd': 'Nama
    // Perayaan' }) - dipakai badge "tanggal merah" di halaman Absensi
    // (lihat absensi.js) & bisa dipakai lagi untuk kalender/laporan lain.
    async getHolidayDates(year) {
        if (!API_BASE_URL) {
            return { success: true, data: {} };
        }
        // [TAMBAHAN 8 Okt 2026] Tanggal merah sudah disalin ke D1 (sync_kv
        // 'holidays:<tahun>'). Worker dulu; kosong/gagal -> Apps Script.
        const y = year || new Date().getFullYear();
        const fast = await this._publicViaWorker('/holidays', { year: y }, 4000);
        if (fast && fast.success === true && fast.data && typeof fast.data === 'object') return fast;
        return this.request('getHolidayDates', { year: y });
    },

    // Hari Libur Nasional yang diinput Admin (Settings > Hari Libur Nasional) - langsung tersimpan & berlaku
    // di absensi, izin, cuti, jadwal jaga operator & Excel Konsolidasi.
    async getHariLiburAdmin(year) {
        return this.request('getHariLiburAdmin', { year, ...this._pbAuth() });
    },
    async saveHariLibur(data) {
        return this.request('saveHariLibur', { ...data, ...this._pbAuth() });
    },
    async deleteHariLibur(id, tanggal, nama) {
        return this.request('deleteHariLibur', { id, tanggal, nama, ...this._pbAuth() });
    },

    // ========== IZIN / PERMISSION ==========

    async getIzin(userId) {
        if (!API_BASE_URL) {
            return { success: true, data: storage.get('izin', []) };
        }
        // [TAMBAHAN 7 Okt 2026] Worker/D1 dulu, gagal -> Apps Script seperti semula.
        const fast = await this._listViaWorker('/izin-list', userId);
        return fast || this.request('getIzin', { userId });
    },

    // Sisa kuota Izin Harian tahun berjalan (dihitung server-side, kuota
    // per-karyawan bisa di-override Admin lewat updateKuotaKaryawan() -
    // lihat getIzinHarianBalance() di Izin.gs)
    async getIzinHarianBalance(userId) {
        if (!API_BASE_URL) {
            return { success: true, data: { tahun: new Date().getFullYear(), kuota: 2, terpakai: 0, sisa: 2 } };
        }
        return this.request('getIzinHarianBalance', { userId });
    },

    async submitIzin(data) {
        if (!API_BASE_URL) {
            const all = storage.get('izin', []);
            data.id = Date.now();
            data.status = 'pending';
            data.appliedAt = new Date().toISOString();
            all.unshift(data);
            storage.set('izin', all);
            return { success: true, data: data };
        }
        return this.request('submitIzin', data);
    },

    // Batalkan pengajuan izin milik sendiri - boleh selama belum final
    // (lihat CANCELABLE_IZIN_STATUSES di cancelIzinData() di Izin.gs).
    // catatan (alasan pembatalan) wajib diisi - ditolak backend kalau kosong.
    async cancelIzin(id, userId, catatan) {
        if (!API_BASE_URL) {
            const all = storage.get('izin', []);
            const izin = all.find(i => i.id === id);
            if (izin) {
                izin.status = 'cancelled';
                izin.cancelledAt = new Date().toISOString();
                izin.cancelledNote = catatan;
                storage.set('izin', all);
            }
            return { success: true, data: izin || { id } };
        }
        return this.request('cancelIzin', { id, userId, catatan });
    },

    async approveIzin(id, approver, catatan, paraf) {
        if (!API_BASE_URL) {
            const all = storage.get('izin', []);
            const item = all.find(i => i.id === id);
            if (item) {
                if (approver?.role === 'manager') {
                    item.status = 'manager_approved';
                    item.managerName = approver.name; item.managerNik = approver.nik;
                } else {
                    item.status = 'approved';
                    item.directorName = approver?.name; item.directorNik = approver?.nik;
                }
                storage.set('izin', all);
            }
            return { success: true, data: item };
        }
        return this.request('approveIzin', { id, approver, catatan, paraf: paraf || null });
    },

    async rejectIzin(id, approver, catatan) {
        if (!API_BASE_URL) {
            const all = storage.get('izin', []);
            const item = all.find(i => i.id === id);
            if (item) { item.status = 'rejected'; storage.set('izin', all); }
            return { success: true, data: item };
        }
        return this.request('rejectIzin', { id, approver, catatan });
    },

    async getAllIzin() {
        if (!API_BASE_URL) {
            return { success: true, data: storage.get('izin', []) };
        }
        return this.request('getAllIzin');
    },

    // Ambil daftar Asmen untuk 1 bagian tertentu, dipakai di dropdown "Pilih Asmen"
    // saat staff mengajukan izin.
    async getAsmenByBagian(bagian) {
        if (!API_BASE_URL) {
            return { success: true, data: [] };
        }
        return this.request('getAsmenByBagian', { bagian });
    },

    // Ambil daftar calon "Approver Absen Luar Radius" mengikuti jenjang
    // struktural (staff->Asmen bagian sama, asmen->Manajer bagian sama,
    // manajer->Direktur) - dipakai dropdown Approver di Edit/Tambah Karyawan.
    async getApproverCandidates(role, bagian) {
        if (!API_BASE_URL) {
            return { success: true, data: [] };
        }
        return this.request('getApproverCandidates', { role, bagian });
    },

    // ========== JOURNALS (JURNAL KERJA) ==========

    async getJournals(userId) {
        if (!API_BASE_URL) {
            const all = storage.get('jurnals', []);
            return { success: true, data: all.filter(j => String(j.userId) === String(userId)) };
        }
        return this.request('getJournals', { userId });
    },

    async saveJournal(data) {
        if (!API_BASE_URL) {
            const all = storage.get('jurnals', []);
            const idx = all.findIndex(j => j.userId === data.userId && j.date === data.date);
            if (idx >= 0) { all[idx] = { ...all[idx], ...data }; } else { data.id = Date.now(); all.unshift(data); }
            storage.set('jurnals', all);
            return { success: true, data: data };
        }
        return this.request('saveJournal', data);
    },

    async getAllJournals() {
        if (!API_BASE_URL) {
            return { success: true, data: storage.get('jurnals', []) };
        }
        return this.request('getAllJournals');
    },

    // ========== EMPLOYEES ==========

    async getEmployees() {
        if (!API_BASE_URL) {
            return { success: true, data: storage.get('admin_employees', []) };
        }
        return this.request('getEmployees');
    },

    async addEmployee(data) {
        if (!API_BASE_URL) {
            const all = storage.get('admin_employees', []);
            if (all.some(e => e.email === data.email)) {
                return { success: false, error: 'Email sudah terdaftar' };
            }
            data.id = Date.now();
            if (!data.avatar) {
                data.avatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(data.name)}&background=F59E0B&color=fff`;
            }
            all.unshift(data);
            storage.set('admin_employees', all);
            return { success: true, data: data };
        }
        return this.request('addEmployee', data);
    },

    async updateEmployee(id, data) {
        if (!API_BASE_URL) {
            const all = storage.get('admin_employees', []);
            const idx = all.findIndex(e => e.id === id);
            if (idx >= 0) { Object.assign(all[idx], data); storage.set('admin_employees', all); }
            return { success: true, data: all[idx] };
        }
        return this.request('updateEmployee', { id, ...data });
    },

    async deleteEmployee(id) {
        if (!API_BASE_URL) {
            let all = storage.get('admin_employees', []);
            all = all.filter(e => e.id !== id);
            storage.set('admin_employees', all);
            return { success: true, data: { id } };
        }
        return this.request('deleteEmployee', { id });
    },

    // ========== SETTINGS ==========

    async getSettings() {
        if (!API_BASE_URL) {
            const company = storage.get('company', { name: 'Portal Karyawan', logo: '' });
            return {
                success: true,
                data: { company_name: company.name, company_logo: company.logo }
            };
        }
        return this.request('getSettings');
    },

    // PERBAIKAN PERFORMA (2026-09-01) - lihat catatan lengkap di
    // getSettingByKey() (Setting.gs). Ambil HANYA 1 key setting (bukan
    // seluruh sheet Settings lewat getSettings()) - dipakai
    // jadwalJagaOperator.loadAndRender() supaya pindah Unit/Bulan/Tahun di
    // halaman Jadwal Jaga Operator tidak perlu baca ulang SELURUH sheet
    // Settings tiap kali.
    async getSettingByKey(key) {
        if (!API_BASE_URL) {
            return { success: true, data: null };
        }
        return this.request('getSettingByKey', { key });
    },

    async saveSetting(key, value) {
        if (!API_BASE_URL) {
            if (key === 'company_name' || key === 'company_logo') {
                const company = storage.get('company', { name: '', logo: '' });
                if (key === 'company_name') company.name = value;
                if (key === 'company_logo') company.logo = value;
                storage.set('company', company);
            }
            return { success: true, data: { key, value } };
        }
        return this.request('saveSetting', { key, value });
    },

    async saveSettingsBulk(settingsObj) {
        if (!API_BASE_URL) {
            Object.keys(settingsObj).forEach(key => {
                if (key === 'company_name' || key === 'company_logo') {
                    const company = storage.get('company', { name: '', logo: '' });
                    if (key === 'company_name') company.name = settingsObj[key];
                    if (key === 'company_logo') company.logo = settingsObj[key];
                    storage.set('company', company);
                }
            });
            return { success: true, data: settingsObj };
        }
        return this.request('saveSettingsBulk', { settings: settingsObj });
    },

    // ========== SCHEDULE ==========

    async getSchedule(month, year) {
        if (!API_BASE_URL) {
            const key = `schedule_${year}_${month}`;
            return { success: true, data: storage.get(key, {}) };
        }
        return this.request('getSchedule', { month, year });
    },

    async saveSchedule(data) {
        if (!API_BASE_URL) {
            const key = `schedule_${data.year}_${data.month}`;
            storage.set(key, data.schedule || {});
            return { success: true };
        }
        return this.request('saveSchedule', data);
    },

   // ========== LOCAL AUTH FALLBACK ==========

    _localLogin(email, password) {
        return { success: true, data: null };
    },

    // [PERBAIKAN] Field `error` teknis di bawah SENGAJA TIDAK diubah -
    // beberapa bagian kode lain (mis. handleClockIn() di absensi.js) cek
    // teksnya persis ("No fallback for action: saveAttendance") untuk tahu
    // kapan harus menyimpan ke antrean offline. Pesan ramah untuk user
    // ditambahkan LEWAT FIELD BARU `userMessage` supaya tidak mengganggu
    // pengecekan itu - tampilan yang mau memakai pesan ramah (mis.
    // handleLogin() di auth.js) tinggal pakai result.userMessage kalau ada.
    _localFallback(action, data, reason) {
        console.warn(`API Fallback: ${action} - using localStorage`);
        // PERBAIKAN (18 September 2026): pesan untuk reason 'timeout'
        // SEBELUMNYA berbunyi "Koneksi internet lambat, coba lagi" -
        // menyalahkan internet HP karyawan secara sepihak, padahal
        // penyebab PALING SERING dari timeout 20 detik ini justru server
        // (Apps Script) yang sedang antre panjang di jam sibuk (banyak
        // karyawan absen bersamaan), BUKAN sinyal HP-nya. Diubah jadi
        // netral - tetap benar untuk kedua kemungkinan (internet lambat
        // ATAU server sedang padat), supaya karyawan/admin tidak salah
        // kira masalahnya ada di HP/sinyal masing-masing saat sebenarnya
        // server yang sedang sibuk.
        const userMessage = reason === 'timeout'
            ? 'Server sedang lambat merespons (bisa jadi sedang banyak yang mengakses bersamaan). Coba lagi dalam beberapa saat.'
            : (reason === 'offline'
                ? 'Tidak ada koneksi internet. Periksa jaringan Anda, lalu coba lagi.'
                : null);
        return { success: false, error: 'No fallback for action: ' + action, userMessage };
    },

    // ========== KARYAWAN ==========
    async getKaryawanList() {
        return this.request('getKaryawanList', {});
    },
    async getExportKaryawanLengkap() {
        return this.request('getExportKaryawanLengkap', {});
    },
    async getKaryawanDetail(id) {
        return this.request('getKaryawanDetail', { id });
    },
    async addKaryawan(data) {
        return this.request('addKaryawan', data);
    },
    async updateKaryawan(id, data) {
        return this.request('updateKaryawan', { id, ...data });
    },
    // [TAMBAHAN] Ubah kuota Cuti Tahunan/Izin Harian KHUSUS karyawan ini
    // (Admin saja, lewat kartu "Sisa Cuti"/"Sisa Izin Harian" di modal
    // Detail Karyawan - lihat karyawan.js adjustKuota()). data hanya berisi
    // field yang mau diubah, mis. { kuotaCutiTahunan: 10 }.
    async updateKuotaKaryawan(id, data) {
        return this.request('updateKuotaKaryawan', { id, ...data });
    },
    async deleteKaryawan(id) {
        return this.request('deleteKaryawan', { id });
    },
    async uploadFotoKaryawan(id, base64Data, mimeType) {
        return this.request('uploadFotoKaryawan', { id, base64Data, mimeType });
    },
    async deleteFotoKaryawan(id) {
        return this.request('deleteFotoKaryawan', { id });
    },
    // Ambil isi 1 file Google Drive sebagai base64 - dipakai fitur pencocokan
    // wajah (face-recognition.js) supaya foto profil bisa dibaca pixel-nya
    // tanpa kena blokir CORS Google Drive (lihat catatan di Karyawan.gs
    // getDriveFileAsBase64).
    async getDriveFileAsBase64(url) {
        return this.request('getDriveFileAsBase64', { url });
    },
    async uploadFileSK(id, base64Data, mimeType, fileName) {
        return this.request('uploadFileSK', { id, base64Data, mimeType, fileName });
    },
    async uploadFileIzin(id, base64Data, mimeType, fileName) {
        return this.request('uploadFileIzin', { id, base64Data, mimeType, fileName });
    },

    // ========== KIRIM PDF SURAT VIA EMAIL ==========
    // PDF-nya sudah di-generate di frontend (persis tampilan "Cetak Surat"),
    // backend di sini cuma menerima base64-nya dan mengirim lewat Gmail.
    async sendSuratEmail(data) {
        return this.request('sendSuratEmail', data);
    },

    // ========== RIWAYAT PENDIDIKAN (link Google Drive Ijazah/Transkrip) ==========
    async getRiwayatPendidikan(userId) {
        return this.request('getRiwayatPendidikan', { userId });
    },
    async saveRiwayatPendidikan(data) {
        return this.request('saveRiwayatPendidikan', data);
    },
    async deleteRiwayatPendidikan(id) {
        return this.request('deleteRiwayatPendidikan', { id });
    },

    // ========== RIWAYAT MUTASI (link Google Drive Dokumen SK Mutasi) ==========
    async getRiwayatMutasi(userId) {
        return this.request('getRiwayatMutasi', { userId });
    },
    // Mutasi Jabatan (Menu Admin > Mutasi) - ubah jabatan/role/bagian + catat riwayat
    async applyMutasiKaryawan(data) {
        return this.request('applyMutasiKaryawan', { ...data, ...this._pbAuth() });
    },
    // Semua riwayat mutasi seluruh karyawan (khusus Admin) - Menu Admin > Mutasi > Semua Riwayat
    async getSemuaRiwayatMutasi() {
        return this.request('getSemuaRiwayatMutasi', { ...this._pbAuth() });
    },
    async saveRiwayatMutasi(data) {
        return this.request('saveRiwayatMutasi', { ...data, ...this._pbAuth() });
    },
    async deleteRiwayatMutasi(id) {
        return this.request('deleteRiwayatMutasi', { id, ...this._pbAuth() });
    },

    // ========== PERMINTAAN BARANG (js/permintaan-barang.js, backend: Permintaan.gs) ==========
    _pbAuth() {
        const u = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
        return u ? { authUserId: u.id, authRole: u.role, sessionToken: u.sessionToken, employeeId: (window.adminSwitch && adminSwitch.isEmployeeMode()) ? (u.employeeId || '') : '' } : {};
    },
    async getPermintaanContext() {
        return this.request('getPermintaanContext', { ...this._pbAuth() });
    },
    async getPermintaanBarangList() {
        return this.request('getPermintaanBarangList', { ...this._pbAuth() });
    },
    async getDetailPermintaanBarang(id) {
        return this.request('getDetailPermintaanBarang', { id, ...this._pbAuth() });
    },
    async buatPermintaanBarang(data) {
        return this.request('buatPermintaanBarang', { ...data, ...this._pbAuth() });
    },
    async delegasiPermintaanBarang(id, kirim) {
        return this.request('delegasiPermintaanBarang', { id, kirim, ...this._pbAuth() });
    },
    async setujuSyaratPermintaanBarang(data) {
        return this.request('setujuSyaratPermintaanBarang', { ...data, ...this._pbAuth() });
    },
    async prosesPengadaanPermintaanBarang(data) {
        return this.request('prosesPengadaanPermintaanBarang', { ...data, ...this._pbAuth() });
    },
    async approvePermintaanBarang(data) {
        return this.request('approvePermintaanBarang', { ...data, ...this._pbAuth() });
    },
    async ajukanUlangPermintaanBarang(data) {
        return this.request('ajukanUlangPermintaanBarang', { ...data, ...this._pbAuth() });
    },
    async hapusPermintaanBarang(id) {
        return this.request('hapusPermintaanBarang', { id, ...this._pbAuth() });
    },
    async getKatalogBarangPermintaan() {
        return this.request('getKatalogBarangPermintaan', { ...this._pbAuth() });
    },

    // ========== TUKAR JADWAL JAGA OPERATOR (js/tukar-jadwal.js, backend: Tukarjadwal.gs) ==========
    async getTukarJadwalContext() {
        return this.request('getTukarJadwalContext', { ...this._pbAuth() });
    },
    async getTukarJadwalSlots(targetId) {
        return this.request('getTukarJadwalSlots', { targetId, ...this._pbAuth() });
    },
    async getTukarJadwalList() {
        return this.request('getTukarJadwalList', { ...this._pbAuth() });
    },
    async ajukanTukarJadwal(data) {
        return this.request('ajukanTukarJadwal', { ...data, ...this._pbAuth() });
    },
    async ajukanTukarJadwalHarian(data) {
        return this.request('ajukanTukarJadwalHarian', { ...data, ...this._pbAuth() });
    },
    async responTukarJadwalHarian(data) {
        return this.request('responTukarJadwalHarian', { ...data, ...this._pbAuth() });
    },
    async tolakManajerTukarJadwal(data) {
        return this.request('tolakManajerTukarJadwal', { ...data, ...this._pbAuth() });
    },
    async prosesTukarJadwal(data) {
        return this.request('prosesTukarJadwal', { ...data, ...this._pbAuth() });
    },
    async batalTukarJadwal(id) {
        return this.request('batalTukarJadwal', { id, ...this._pbAuth() });
    },
    async saveTukarJadwalSetting(maxPerBulan) {
        return this.request('saveTukarJadwalSetting', { maxPerBulan, ...this._pbAuth() });
    },

    // ========== PENGAJUAN KGB (js/kgb.js, backend: Kgbpengajuan.gs) ==========
    async getKgbContext() {
        return this.request('getKgbContext', { ...this._pbAuth() });
    },
    async getKgbList() {
        return this.request('getKgbList', { ...this._pbAuth() });
    },
    async uploadKgbFile(data) {
        return this.request('uploadKgbFile', { ...data, ...this._pbAuth() });
    },
    async ajukanKgb(data) {
        return this.request('ajukanKgb', { ...data, ...this._pbAuth() });
    },
    async prosesKgb(data) {
        return this.request('prosesKgb', { ...data, ...this._pbAuth() });
    },
    async hapusKgb(id) {
        return this.request('hapusKgb', { id, ...this._pbAuth() });
    },
    // Asmen/Admin: unggah SK KGB + catat ke Riwayat KGB pemohon
    async catatSkKgb(data) {
        return this.request('catatSkKgb', { ...data, ...this._pbAuth() });
    },
    // Tabel gaji pokok untuk KGB (backend: Gajipokok.gs)
    async hitungGajiKgb(data) {
        return this.request('hitungGajiKgb', { ...data, ...this._pbAuth() });
    },
    async getKgbPengajuanRiwayat(targetId) {
        return this.request('getKgbPengajuanRiwayat', { targetId: targetId || '', ...this._pbAuth() });
    },

    // ========== TELAAHAN STAF (js/telaah-staf.js, backend: Telaah.gs) ==========
    // Memakai identitas sesi yang sama dengan Permintaan Barang (_pbAuth).
    async getTelaahContext() {
        return this.request('getTelaahContext', { ...this._pbAuth() });
    },
    async getTelaahList() {
        return this.request('getTelaahList', { ...this._pbAuth() });
    },
    async getTelaah(id) {
        return this.request('getTelaahDetail', { id, ...this._pbAuth() });
    },
    async simpanTelaah(data) {
        return this.request('simpanTelaah', { ...data, ...this._pbAuth() });
    },
    async hapusTelaah(id) {
        return this.request('hapusTelaah', { id, ...this._pbAuth() });
    },
    async getTelaahDisposisi(telaahId) {
        return this.request('getTelaahDisposisi', { telaahId, ...this._pbAuth() });
    },
    async ajukanTelaahDisposisi(telaahId) {
        return this.request('ajukanTelaahDisposisi', { telaahId, ...this._pbAuth() });
    },
    async getTelaahDisposisiApprover(telaahId, key) {
        return this.request('getTelaahDisposisiApprover', { telaahId, key, ...this._pbAuth() });
    },
    async approveTelaahDisposisi(data) {
        return this.request('approveTelaahDisposisi', { ...data, ...this._pbAuth() });
    },
    async getTelaahLampiran(telaahId) {
        return this.request('getTelaahLampiran', { telaahId, ...this._pbAuth() });
    },
    async uploadTelaahFoto(telaahId, base64) {
        return this.request('uploadTelaahFoto', { telaahId, base64, ...this._pbAuth() });
    },
    async simpanTelaahLampiran(data) {
        return this.request('simpanTelaahLampiran', { ...data, ...this._pbAuth() });
    },

    // ========== SLIP GAJI (js/slip-gaji.js, backend: SlipGaji.gs) ==========
    // Setiap aksi membawa identitas sesi (authUserId/authRole/sessionToken)
    // supaya server bisa memastikan siapa yang meminta - admin untuk
    // import/kirim, karyawan hanya untuk slip miliknya sendiri.
    _slipAuth() {
        const u = (typeof auth !== 'undefined' && auth.getCurrentUser) ? auth.getCurrentUser() : null;
        return u ? { authUserId: u.id, authRole: u.role, sessionToken: u.sessionToken } : {};
    },
    async importSlipGaji(data) {
        return this.request('importSlipGaji', { ...data, ...this._slipAuth() });
    },
    async getSlipGajiPeriode() {
        return this.request('getSlipGajiPeriode', { ...this._slipAuth() });
    },
    async getSlipGajiList(periode) {
        return this.request('getSlipGajiList', { periode, ...this._slipAuth() });
    },
    async kirimSlipGaji(data) {
        return this.request('kirimSlipGaji', { ...data, ...this._slipAuth() });
    },
    async hapusSlipGajiPeriode(periode) {
        return this.request('hapusSlipGajiPeriode', { periode, ...this._slipAuth() });
    },
    async assignSlipGajiKaryawan(id, userId) {
        return this.request('assignSlipGajiKaryawan', { id, userId, ...this._slipAuth() });
    },
    async getSlipGajiSaya() {
        return this.request('getSlipGajiSaya', { ...this._slipAuth() });
    },
    // Slip Gaji Pegawai Outsourcing (format Koperasi) - lihat SlipOutsourcing.gs
    async getSlipOutsourcingAdmin(periode) {
        return this.request('getSlipOutsourcingAdmin', { periode, ...this._slipAuth() });
    },
    async saveSlipOutsourcing(data) {
        return this.request('saveSlipOutsourcing', { ...data, ...this._slipAuth() });
    },
    async kirimSlipOutsourcing(data) {
        return this.request('kirimSlipOutsourcing', { ...data, ...this._slipAuth() });
    },
    async getSlipOutsourcingSaya() {
        return this.request('getSlipOutsourcingSaya', { ...this._slipAuth() });
    },
    async tambahSlipGaji(data) {
        return this.request('tambahSlipGaji', { ...data, ...this._slipAuth() });
    },
    async updateSlipGaji(data) {
        return this.request('updateSlipGaji', { ...data, ...this._slipAuth() });
    },
    async hapusSlipGaji(id) {
        return this.request('hapusSlipGaji', { id, ...this._slipAuth() });
    },
    async simpanSlipGajiTtd(data) {
        return this.request('simpanSlipGajiTtd', { ...data, ...this._slipAuth() });
    },

    // ========== RIWAYAT KGB / KENAIKAN GAJI BERKALA ==========
    async getRiwayatKgb(userId) {
        return this.request('getRiwayatKgb', { userId, ...this._pbAuth() });
    },
    async saveRiwayatKgb(data) {
        return this.request('saveRiwayatKgb', { ...data, ...this._pbAuth() });
    },
    async deleteRiwayatKgb(id) {
        return this.request('deleteRiwayatKgb', { id, ...this._pbAuth() });
    },

    // ========== RIWAYAT GOLONGAN ==========
    async getRiwayatGolongan(userId) {
        return this.request('getRiwayatGolongan', { userId });
    },
    async saveRiwayatGolongan(data) {
        return this.request('saveRiwayatGolongan', { ...data, ...this._pbAuth() });
    },
    // sumber: 'admin' (form Data Karyawan) atau 'user' (Edit Profil) - dicek ulang di server (Golongan.gs)
    async deleteRiwayatGolongan(id, sumber) {
        return this.request('deleteRiwayatGolongan', { id, sumber, ...this._pbAuth() });
    },

    // ========== RIWAYAT KARYAWAN (link Google Drive Dokumen SK CAPEG) ==========
    async getRiwayatKaryawan(userId) {
        return this.request('getRiwayatKaryawan', { userId });
    },
    async saveRiwayatKaryawan(data) {
        return this.request('saveRiwayatKaryawan', data);
    },
    async deleteRiwayatKaryawan(id) {
        return this.request('deleteRiwayatKaryawan', { id });
    }

};  // ← penutup object api

// Expose to global
window.api = api;

// Helper: always return a valid avatar URL
window.getAvatarUrl = function (emp) {
    if (emp && emp.avatar && emp.avatar.startsWith('http')) {
        return emp.avatar;
    }
    const name = (emp && emp.name) ? emp.name : 'User';
    const colors = ['3B82F6', '10B981', 'F59E0B', 'EF4444', '8B5CF6', 'EC4899', '14B8A6', '6B7280'];
    const colorIdx = name.charCodeAt(0) % colors.length;
    return `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=${colors[colorIdx]}&color=fff`;
};

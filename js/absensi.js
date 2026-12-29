/**
 * Portal Karyawan - Absensi
 * PT. Tirta Agung Amuntai
 */

const absensi = {
    currentState: 'waiting',
    attendanceData: {},
    accessInfo: null,      // hasil checkAttendanceAccess dari backend
    liveClockInterval: null,

    /**
     * Badge kecil di menu sidebar "Absensi" (titik oranye) DAN badge teks
     * "SPPD Menunggu Approval" di bawah jam shift kartu Absensi - keduanya
     * muncul kalau karyawan yang login punya Surat Tugas/SPPD yang masih
     * berstatus 'pending' (belum disetujui/ditolak), hilang otomatis
     * begitu semua SPPD-nya sudah diputuskan (approved/rejected). Dipanggil
     * dari 3 tempat: (1) auth.js showApp() - sekali tiap kali login/buka
     * aplikasi, sama seperti notifications.init(); (2) absensi.js init(),
     * dengan angka yang sudah didapat lewat getAbsensiPageData() (lihat
     * poin [TAMBAHAN] di bawah); (3) surat-tugas.js setelah submit SPPD
     * baru berhasil, supaya badge-nya langsung muncul tanpa reload halaman.
     *
     * [TAMBAHAN - optimasi jam sibuk, 15 September 2026] preFetchedHasPending
     * (boolean, opsional): kalau diisi, fungsi ini TIDAK memanggil server
     * sendiri lagi - tinggal pakai angka yang sudah didapat pemanggilnya
     * (dipakai absensi.js init(), yang sudah dapat angka ini gratis dari 1
     * permintaan gabungan getAbsensiPageData()). Dua pemanggil LAIN
     * (auth.js, surat-tugas.js) TETAP memanggil TANPA argumen seperti
     * sebelumnya - otomatis jatuh ke perilaku lama (fetch sendiri lewat
     * api.getSuratTugas()), tidak ada yang berubah untuk keduanya.
     */
    async refreshSuratTugasBadge(preFetchedHasPending) {
        const navBadge = document.getElementById('nav-badge-absensi');
        const shiftBadge = document.getElementById('shift-badge-surat-tugas');
        if (!navBadge && !shiftBadge) return;

        if (typeof preFetchedHasPending === 'boolean') {
            if (navBadge) navBadge.style.display = preFetchedHasPending ? '' : 'none';
            if (shiftBadge) shiftBadge.style.display = preFetchedHasPending ? 'inline-flex' : 'none';
            if (window.suratTugas) suratTugas.setPending(preFetchedHasPending);
            return;
        }

        try {
            const user = auth.getCurrentUser ? auth.getCurrentUser() : null;
            if (!user) {
                if (navBadge) navBadge.style.display = 'none';
                if (shiftBadge) shiftBadge.style.display = 'none';
                return;
            }
            const effectiveId = user.employeeId || user.id;
            const res = await api.getSuratTugas(effectiveId);
            const hasPending = res.success && (res.data || []).some(st => st.status === 'pending');
            if (res.success && window.suratTugas) {
                const hariIni = (typeof dateTime !== 'undefined' && dateTime.getLocalDate) ? dateTime.getLocalDate() : new Date().toISOString().split('T')[0];
                suratTugas.setAktif((res.data || []).some(st => {
                    const s = st.status || 'pending';
                    if (s !== 'pending' && s !== 'approved') return false;
                    const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(st.tanggalSelesai || st.tanggalMulai || ''));
                    return s === 'pending' || !m || m[1] >= hariIni;
                }));
            }
            if (navBadge) navBadge.style.display = hasPending ? '' : 'none';
            if (shiftBadge) shiftBadge.style.display = hasPending ? 'inline-flex' : 'none';
            if (window.suratTugas) suratTugas.setPending(hasPending);
        } catch (e) {
            // Diam-diam saja kalau gagal - badge bukan info kritikal,
            // jangan sampai memunculkan error yang mengganggu.
            console.error('Gagal memuat status badge Surat Tugas:', e);
        }
    },

    // BUGFIX (2026-08-31): lihat catatan lengkap di handleClockIn() di
    // bawah - field ini SENGAJA tidak ikut direset di init() (beda dari
    // currentState/attendanceData/accessInfo di atas).
    _pendingAction: null,
    // BUGFIX (2026-08-31, lanjutan): penanda urutan "siapa yang terakhir
    // menang menerapkan tampilan" antara init() (dipicu navigate) dan
    // processWithVerification() (dipicu absen tersimpan) - lihat catatan
    // lengkap di init() & processWithVerification() di bawah. SENGAJA
    // tidak ikut direset di init() (sama seperti _pendingAction) supaya
    // urutannya tetap konsisten dilacak lintas panggilan init().
    _renderGen: 0,

    // [TAMBAHAN - analisis bug "sesi Masuk hilang karena app ditutup
    // sebelum proses simpan selesai"] Dipanggil dari init() di bawah,
    // tiap kali halaman Absensi dibuka. Cek localStorage: kalau
    // 'temp_attendance' MASIH ADA, itu tandanya proses simpan absen
    // sebelumnya TIDAK PERNAH sampai selesai (kalau berhasil, key ini
    // otomatis dihapus - lihat storage.remove('temp_attendance') di
    // processWithVerification() di bawah) - kemungkinan besar karena app
    // ditutup TOTAL persis di tengah proses simpan latar belakang (lihat
    // catatan lengkap di face-recognition.js confirmAttendance()).
    //
    // SENGAJA TIDAK auto-kirim ulang diam-diam di sini: jam yang tercatat
    // sebagai clockIn/dst diambil dari jam SERVER SAAT PROSES SIMPAN
    // BERJALAN (bukan saat wajah difoto, lihat processWithVerification())
    // - kalau data lama ini dikirim ulang begitu saja belakangan, jam
    // yang tercatat jadi jam SAAT RESUME INI, bukan jam sebenarnya
    // karyawan absen tadi - bisa keliru tercatat "terlambat". Makanya di
    // sini cuma MEMBERITAHU karyawan lewat toast supaya sadar & bisa
    // absen ulang sendiri (kalau masih hari yang sama, tombolnya memang
    // otomatis masih aktif karena sesi itu belum tercatat) atau lapor
    // Admin untuk koreksi manual (kalau sudah beda hari - tidak bisa
    // diperbaiki lewat absen ulang biasa karena hari itu sudah lewat).
    _notifyUnsavedAttendanceIfAny() {
        // BUGFIX (23 September 2026): SEBELUMNYA fungsi ini langsung
        // mengecek localStorage begitu dipanggil - tapi confirmAttendance()
        // (face-recognition.js) MEMANG menyimpan 'temp_attendance' LALU
        // LANGSUNG router.navigate('absensi') SEBELUM proses simpan ke
        // server (latar belakang) sempat selesai. Navigate itu sendiri
        // memicu absensi.init() -> memanggil fungsi ini di awal - jadi
        // key 'temp_attendance' HAMPIR SELALU masih ada di titik ini
        // (proses simpan belum sempat menghapusnya), membuat warning "sesi
        // gagal tersimpan" ini SALAH muncul di HAMPIR SETIAP absen
        // berhasil, bukan cuma saat aplikasi benar-benar ditutup di tengah
        // proses seperti niat awalnya.
        // window.absensi._pendingAction (diisi PERSIS sebelum navigate itu
        // di confirmAttendance(), baru dikosongkan setelah simpan
        // benar-benar selesai) adalah penanda "proses simpan MASIH
        // BERJALAN SEKARANG" - kalau ini masih terisi, 'temp_attendance'
        // yang ditemukan PASTI milik proses yang sedang berjalan itu
        // sendiri (bukan sisa sesi lama yang ditinggal), jadi jangan
        // dianggap gagal dulu.
        if (this._pendingAction) return;

        const leftover = storage.get('temp_attendance');
        if (!leftover || !leftover.action) return;

        // [PERBAIKAN 13 Nov 2026] Kalau absennya ternyata SUDAH tersimpan di antrean HP
        // (tulis-dulu), jangan suruh karyawan absen ulang - cukup tenangkan, akan tersinkron.
        if (typeof offlineQueue !== 'undefined') {
            offlineQueue.getPendingCount().then((n) => {
                if (n > 0) {
                    storage.remove('temp_attendance');
                    toast.info('Absen Anda tersimpan di HP dan sedang disinkronkan ke server. Tidak perlu absen ulang.');
                } else {
                    this._warnLeftoverAttendance(leftover);
                }
            }).catch(() => this._warnLeftoverAttendance(leftover));
            return;
        }
        this._warnLeftoverAttendance(leftover);
    },

    _warnLeftoverAttendance(leftover) {
        const snapshot = leftover.baseAttendanceData || {};
        const todayStr = (typeof dateTime !== 'undefined' && dateTime.getLocalDate)
            ? dateTime.getLocalDate()
            : new Date().toISOString().split('T')[0];
        const actionLabel = {
            'clock-in': 'Masuk', 'break': 'Istirahat',
            'after-break': 'Selesai Istirahat', 'clock-out': 'Pulang'
        }[leftover.action] || leftover.action;

        console.warn('Ditemukan sesi absen yang sempat gagal tersimpan (aplikasi tertutup di tengah proses):', leftover);

        if (snapshot.date === todayStr) {
            toast.warning(`Jangan tutup aplikasi sampai muncul notif tersimpan. Cek riwayat Anda - kalau sesi "${actionLabel}" belum tercatat, absen ulang.`);
        } else {
            toast.error(`Jangan tutup aplikasi sampai muncul notif tersimpan. Cek riwayat Anda tgl ${snapshot.date || '-'} - kalau sesi "${actionLabel}" belum tercatat, hubungi Admin (sudah lewat hari itu).`);
        }

        // Sudah diberitahukan - hapus supaya tidak terus-menerus muncul
        // tiap kali halaman Absensi dibuka ulang.
        storage.remove('temp_attendance');
    },

    // [TAMBAHAN] Tampilkan/sembunyikan banner "sedang menyimpan absen,
    // jangan tutup aplikasi" (elemen #pending-save-info di index.html)
    // sesuai window.absensi._pendingAction - terisi selagi proses simpan
    // absen ke server (setelah verifikasi wajah) masih berjalan di latar
    // belakang (lihat face-recognition.js confirmAttendance()). Dipanggil
    // di init() di bawah supaya banner ini langsung kelihatan begitu
    // halaman Absensi dibuka (kalau memang masih ada proses simpan yang
    // berjalan) - dan otomatis hilang lagi begitu proses itu selesai,
    // karena confirmAttendance() memicu absensi.init() SEKALI LAGI setelah
    // _pendingAction dikosongkan (lihat catatan reorder di sana - PENTING:
    // urutannya SENGAJA dibalik supaya _pendingAction sudah kosong DULU
    // sebelum navigate kedua itu jalan, kalau tidak banner ini malah
    // nyangkut terus muncul walau absennya sudah beres tersimpan).
    _updatePendingSaveBanner() {
        const banner = document.getElementById('pending-save-info');
        // Banner kuning lama diganti loading layar penuh (_toggleSaveOverlay) - tetap disembunyikan.
        if (banner) banner.style.display = 'none';
        this._toggleSaveOverlay(!!this._pendingAction);
    },

    /** Loading "Absensi sedang disimpan..." selama proses simpan absen ke server berjalan. */
    _toggleSaveOverlay(show) {
        let el = document.getElementById('absensi-save-overlay');
        if (!show) {
            if (this._saveOverlayTimer) { clearInterval(this._saveOverlayTimer); this._saveOverlayTimer = null; }
            if (el) el.remove();
            return;
        }
        if (el) return;
        if (!document.getElementById('absensi-save-overlay-css')) {
            const st = document.createElement('style');
            st.id = 'absensi-save-overlay-css';
            st.textContent = `
#absensi-save-overlay{position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;padding:24px;
  background:radial-gradient(circle at 50% 35%,rgba(99,102,241,.16),transparent 60%),rgba(241,245,249,.9);
  -webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);animation:aso-in .25s ease both}
#absensi-save-overlay .aso-card{width:100%;max-width:320px;padding:30px 24px 24px;text-align:center;background:rgba(255,255,255,.92);
  border:1px solid rgba(255,255,255,.7);border-radius:28px;box-shadow:0 30px 70px rgba(30,41,59,.18),0 4px 14px rgba(99,102,241,.12);animation:aso-rise .4s cubic-bezier(.2,.8,.2,1) both}
#absensi-save-overlay .aso-ring{width:84px;height:84px;border-radius:50%;
  background:conic-gradient(from 0deg,#6366F1,#8B5CF6,#06B6D4,rgba(99,102,241,0) 78%);animation:aso-spin 1.1s linear infinite;
  -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 7px),#000 calc(100% - 6px));mask:radial-gradient(farthest-side,transparent calc(100% - 7px),#000 calc(100% - 6px))}
#absensi-save-overlay .aso-ic{position:absolute;left:50%;top:50%;width:62px;height:62px;margin:-31px 0 0 -31px;border-radius:50%;
  background:linear-gradient(135deg,#EEF2FF,#E0E7FF);color:#6366F1;display:flex;align-items:center;justify-content:center;font-size:1.55rem;animation:aso-pulse 1.8s ease-in-out infinite}
#absensi-save-overlay .aso-wrap{position:relative;height:84px;margin:0 auto 20px;width:84px}
#absensi-save-overlay .aso-wrap .aso-ring{position:absolute;inset:0}
#absensi-save-overlay h3{margin:0 0 6px;font-size:1.08rem;font-weight:700;color:#1E293B;letter-spacing:-.01em}
#absensi-save-overlay .aso-step{min-height:20px;margin:0 0 16px;font-size:.85rem;font-weight:500;color:#6366F1;transition:opacity .25s}
#absensi-save-overlay .aso-bar{height:6px;border-radius:99px;background:#E2E8F0;overflow:hidden;margin-bottom:16px}
#absensi-save-overlay .aso-bar i{display:block;height:100%;width:40%;border-radius:99px;background:linear-gradient(90deg,#6366F1,#8B5CF6,#06B6D4);animation:aso-bar 1.3s ease-in-out infinite}
#absensi-save-overlay .aso-note{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;text-align:left;font-size:.76rem;line-height:1.45;color:#92400E;background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px}
#absensi-save-overlay .aso-note i{margin-top:2px;color:#D97706}
@keyframes aso-in{from{opacity:0}to{opacity:1}}
@keyframes aso-rise{from{opacity:0;transform:translateY(16px) scale(.96)}to{opacity:1;transform:none}}
@keyframes aso-spin{to{transform:rotate(360deg)}}
@keyframes aso-pulse{0%,100%{transform:scale(1)}50%{transform:scale(.92)}}
@keyframes aso-bar{0%{transform:translateX(-110%)}100%{transform:translateX(280%)}}
@media (prefers-reduced-motion:reduce){#absensi-save-overlay *{animation-duration:3s!important}}`;
            document.head.appendChild(st);
        }
        el = document.createElement('div');
        el.id = 'absensi-save-overlay';
        el.setAttribute('role', 'status');
        el.innerHTML = '<div class="aso-card"><div class="aso-wrap"><div class="aso-ring"></div><div class="aso-ic"><i class="fas fa-fingerprint"></i></div></div>'
            + '<h3>Absensi sedang disimpan</h3><p class="aso-step" id="aso-step">Menyimpan data absensi...</p>'
            + '<div class="aso-bar"><i></i></div>'
            + '<div class="aso-note"><i class="fas fa-circle-info"></i><span>Jangan tutup aplikasi/tab ini sampai muncul notifikasi berhasil.</span></div></div>';
        document.body.appendChild(el);
        const langkah = ['Menyimpan data absensi...', 'Mengirim foto verifikasi...', 'Mencatat ke server...', 'Hampir selesai...'];
        let i = 0;
        this._saveOverlayTimer = setInterval(() => {
            const t = document.getElementById('aso-step');
            if (!t) { clearInterval(this._saveOverlayTimer); this._saveOverlayTimer = null; return; }
            i = Math.min(i + 1, langkah.length - 1);
            t.textContent = langkah[i];
        }, 2500);
    },

    async init() {
    // BUGFIX (2026-08-31, lanjutan): tangkap this._renderGen SAAT init()
    // ini mulai - lihat penjelasan lengkap di pengecekan myRenderGen di
    // bawah (setelah data selesai dimuat).
    const myRenderGen = ++this._renderGen;

    // [TAMBAHAN - PERMINTAAN ADMIN] Penanda "data absen hari ini SUDAH
    // dikonfirmasi ASLI dari server" - lihat lengkap di
    // _blockIfPageStillLoading() (dipanggil paling awal di setiap
    // handleClockIn/handleBreak/handleAfterBreak/handleClockOut di bawah).
    // SENGAJA direset ke false di SETIAP kali halaman Absensi dibuka
    // (termasuk dibuka ULANG) - supaya user tidak bisa menekan tombol
    // Masuk/Istirahat/Pulang memakai tampilan cache HP (lihat
    // cachedSnapshot di bawah, yang SENGAJA langsung menyalakan tombol
    // secepatnya demi tampilan responsif) SEBELUM data itu benar-benar
    // dikonfirmasi masih berlaku oleh server saat ini juga. Diset true
    // lagi setelah Promise.all data asli di bawah selesai (tepat sebelum
    // initButtons()/updateUI() dipanggil dengan data yang sudah pasti
    // valid).
    this._pageDataLoaded = false;

    // PERBAIKAN PERFORMA: reset cache pemanggilan getIzin() tiap kali
    // halaman Absensi dibuka ulang (lihat _getIzinDataOnce() di bawah) -
    // supaya SELALU fresh per kunjungan halaman, bukan memakai data lama
    // dari kunjungan sebelumnya.
    this._izinDataPromise = null;

    // [TAMBAHAN - optimasi jam sibuk, 15 September 2026] SATU permintaan
    // GABUNGAN ke backend (getAbsensiPageData) - menggantikan yang
    // SEBELUMNYA 4 request terpisah: checkAttendanceAccess (dulu di
    // loadAccessInfo()), getTodayAttendance (dulu di loadTodayAttendance()),
    // plus badge SPPD & Sanggahan Absensi (dulu masing-masing manggil
    // api.getSuratTugas()/api.getSanggahanAbsensi() sendiri). Sekarang
    // cukup 1 eksekusi script Apps Script per kunjungan halaman, bukan 4 -
    // mengurangi beban ke kuota concurrent execution yang dipakai BERSAMA
    // oleh semua karyawan (lihat pembahasan soal jam sibuk 07:30-08:10).
    //
    // PENTING: checkAttendanceAccess()/getTodayAttendance() SENDIRI (logic
    // penentuan jadwal/sesi/status Hadir-Terlambat-Libur di dalamnya) SAMA
    // SEKALI TIDAK DISENTUH - keduanya tetap dipanggil APA ADANYA, cuma
    // dari DALAM 1 fungsi pembungkus di backend (getAbsensiPageData() di
    // Attendance.gs). Endpoint checkAttendanceAccess/getTodayAttendance
    // yang lama juga TETAP ADA, tetap dipakai tempat lain yang memang
    // butuh memanggilnya sendiri-sendiri (mis. form Sanggahan Absensi yang
    // mengecek jadwal untuk tanggal yang berbeda-beda).
    //
    // Promise-nya SENGAJA cuma "ditembak" di sini, BELUM di-`await` -
    // supaya TIDAK menunda tampilan instan dari cache HP di bawah (blok
    // "TAMBAHAN 2026-09-14"), yang memang harus tetap secepat sebelumnya.
    // Promise yang SAMA dipakai ulang di 2 tempat di bawah (badge &
    // Promise.all loadTodayAttendance) - TIDAK fetch dua kali.
    const pageDataPromise = this._loadAbsensiPageDataOnce();

    // Sekalian refresh badge "menunggu approval" Surat Tugas/SPPD di menu
    // sidebar tiap kali halaman ini dibuka - jaga-jaga kalau SPPD-nya baru
    // saja diputuskan Admin sejak terakhir login (fire-and-forget, tidak
    // perlu ditunggu, bukan bagian kritikal dari render halaman ini).
    //
    // [TAMBAHAN - optimasi jam sibuk] Dikasih jeda acak 0-1.5 detik dulu
    // sebelum dipanggil - HANYA untuk panggilan badge non-kritikal ini
    // (bukan proses login/render utama absensi, yang tetap secepat
    // sebelumnya). Karyawan biasanya buka halaman Absensi persis di jam
    // yang sama (07:30-08:10), jadi tanpa jeda ini, badge SPPD & Sanggahan
    // Absensi dari SEMUA karyawan menumpuk memanggil server di detik yang
    // sama persis - padahal badge ini tidak kritikal, telat setengah detik
    // pun tidak akan disadari user. Menyebar beban ini sedikit membantu
    // meringankan antrean di jam sibuk tanpa mengorbankan pengalaman user.
    //
    // [TAMBAHAN - optimasi jam sibuk, lanjutan] Angka pending SPPD/
    // Sanggahan Absensi dipakai ULANG dari pageDataPromise di atas
    // (sudah ikut terhitung di getAbsensiPageData()) - refreshSuratTugasBadge()/
    // sanggahanAbsensi.refreshBadge() TIDAK lagi melakukan request sendiri
    // di sini (2 request lagi yang hilang). Kalau pageDataPromise gagal
    // (pageData null), kedua fungsi itu dipanggil TANPA argumen seperti
    // semula - otomatis jatuh ke perilaku lama (fetch sendiri-sendiri),
    // tidak ada badge yang salah tampil gara-gara ini.
    // Kunci tombol Input SPPD langsung begitu data halaman datang (tanpa
    // menunggu jeda acak badge di bawah) supaya tidak sempat ke-klik dobel.
    Promise.resolve(pageDataPromise).then(pd => {
        if (pd && pd.pending && window.suratTugas) {
            suratTugas.setPending(pd.pending.suratTugas > 0);
            if (typeof pd.pending.suratTugasAktif === 'boolean') suratTugas.setAktif(pd.pending.suratTugasAktif);
        }
    }).catch(() => {});
    // [TAMBAHAN] Tombol Input SPK dinonaktifkan selama ada SPK pending untuk
    // HARI INI - lihat spk.refreshLock() di spk.js. Angka pending SPK dipakai
    // ulang dari data halaman (tanpa request tambahan kalau 0).
    Promise.resolve(pageDataPromise).then(pd => {
        if (window.spk) spk.refreshLock(pd && pd.pending ? pd.pending.spk : undefined);
    }).catch(() => {});
    const badgeJitterMs = Math.random() * 1500;
    setTimeout(async () => {
        const pageData = await pageDataPromise;
        this.refreshSuratTugasBadge(pageData ? pageData.pending.suratTugas > 0 : undefined);
        // [TAMBAHAN] Sama seperti di atas, tapi untuk sub-teks tombol
        // "Sanggahan Absensi" - lihat sanggahanAbsensi.refreshBadge()
        // (sanggahan-absensi.js).
        if (window.sanggahanAbsensi) sanggahanAbsensi.refreshBadge(pageData ? pageData.pending.sanggahanAbsensi : undefined);
    }, badgeJitterMs);

    // [TAMBAHAN] Lihat catatan lengkap di _notifyUnsavedAttendanceIfAny()
    // di atas - fire-and-forget, tidak perlu ditunggu.
    this._notifyUnsavedAttendanceIfAny();

    // [TAMBAHAN] Lihat catatan lengkap di _updatePendingSaveBanner() di
    // bawah - dipanggil paling awal supaya banner-nya langsung tampil
    // begitu halaman dibuka, tanpa perlu menunggu data absen selesai
    // dimuat dulu.
    this._updatePendingSaveBanner();

    const comingSoonEl = document.getElementById('absensi-coming-soon');
    const realContentEl = document.getElementById('absensi-real-content');

    if (comingSoonEl) comingSoonEl.style.display = 'none';
    if (realContentEl) realContentEl.style.display = '';

    // [TAMBAHAN 2026-09-14, permintaan admin: "loading-nya bisa dipercepat
    // pakai cache HP?"] Sebelum reset state & tampilkan "Memuat...", coba
    // dulu tampilkan sekilas hasil kunjungan TERAKHIR (kalau ada & masih
    // dari HARI INI) langsung dari cache HP (localStorage) - supaya kartu
    // status/tombol/timeline langsung kelihatan SEKETIKA, tidak nunggu
    // kosong dulu. Ini CUMA lapisan "tampilan sementara" di atas alur yang
    // SUDAH ADA di bawah - Promise.all(loadAccessInfo/loadTodayAttendance/
    // loadAttendanceHistory) ke server TETAP jalan seperti biasa persis
    // sama sekali tidak dilewati, dan begitu hasil ASLI dari server datang,
    // this.updateUI()/renderTimeline() di baris paling bawah otomatis
    // menimpa tampilan sementara ini dengan data yang benar (lihat juga
    // _saveAttendanceSnapshotToCache() di bawah, dipanggil di ujung
    // fungsi ini setelah data asli terkonfirmasi). Kalau tidak ada cache
    // valid, baris di bawah ini tidak melakukan apa-apa - perilaku persis
    // seperti sebelum perubahan ini.
    const cachedSnapshot = this._readAttendanceSnapshotFromCache();
    if (cachedSnapshot) {
        this.accessInfo = cachedSnapshot.accessInfo;
        this.attendanceData = cachedSnapshot.attendanceData;
        this.updateShiftInfoCard();
        this.initButtons();
        this.renderTimeline();
        this.updateUI();
        // PENAMBAHAN: tampilan cache HP juga diberi penanda "memuat" pada
        // ikon jam, karena datanya belum dikonfirmasi server (tombol absen
        // juga masih dicegat oleh _blockIfPageStillLoading()). Otomatis
        // hilang saat updateUI() dipanggil dengan data asli.
        const cachedRingEl = document.querySelector('.status-ring');
        if (cachedRingEl) cachedRingEl.classList.add('is-loading');
    }

    // Reset state dulu sebelum load data baru
    this.currentState = 'waiting';
    if (!cachedSnapshot) {
        this.attendanceData = {};
        this.accessInfo = null;
    }

    // Tampilkan status "Memuat..." dulu supaya tombol/teks lama tidak
    // sempat kelihatan seolah sudah siap-pakai sebelum data asli datang.
    // Kalau BARU SAJA ditampilkan dari cache di atas, lewati baris ini -
    // biarkan tampilan cache itu yang kelihatan (bukan "Memuat...") sampai
    // data asli dari server datang dan menimpanya sendiri di updateUI().
    if (!cachedSnapshot) {
        const statusText = document.querySelector('.status-text');
        const statusSubtext = document.querySelector('.status-subtext');
        if (statusText) statusText.textContent = 'Memuat...';
        if (statusSubtext) statusSubtext.textContent = 'Mengecek data absensi Anda';
        // PENAMBAHAN (2026-09-15): tambah class "is-loading" ke lingkaran
        // status supaya ikon jam-nya ikut berputar pelan selama "Memuat..."
        // (lihat .status-ring.is-loading di absensi.css) - sebelumnya cuma
        // teksnya yang berubah, ikonnya diam saja jadi kurang kelihatan
        // sedang memuat. Class ini tidak perlu dilepas manual - updateUI()
        // di bawah sudah me-reset penuh className .status-ring begitu data
        // asli datang (statusRing.className = 'status-ring'), jadi otomatis
        // hilang sendiri.
        const statusRingEl = document.querySelector('.status-ring');
        if (statusRingEl) statusRingEl.classList.add('is-loading');
        ['btn-clock-in', 'btn-break', 'btn-after-break', 'btn-clock-out'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) btn.disabled = true;
        });
    }

    // PENAMBAHAN: jam & tanggal di kartu Shift baru mulai berjalan SETELAH
    // data absensi selesai dimuat (initLiveClock() di ujung init()), jadi
    // selama menunggu, tampilkan status "memuat" yang jelas (bukan teks
    // statis yang mirip jam asli). Kalau jam sudah berjalan dari kunjungan
    // sebelumnya (this.liveClockInterval), jangan dikosongkan lagi karena
    // jamnya sudah benar.
    if (!this.liveClockInterval) {
        const clockEl = document.getElementById('live-clock');
        const dateEl  = document.getElementById('live-date');
        if (clockEl) { clockEl.textContent = '--:--:--'; clockEl.classList.add('is-loading'); }
        if (dateEl)  { dateEl.textContent  = 'Memuat tanggal...'; dateEl.classList.add('is-loading'); }
    }
    if (!cachedSnapshot) {
        const shiftNameEl = document.getElementById('current-shift-name');
        const shiftTimeEl = document.getElementById('current-shift-time');
        if (shiftNameEl) { shiftNameEl.textContent = 'Memuat jadwal...'; shiftNameEl.classList.add('is-loading'); }
        if (shiftTimeEl) { shiftTimeEl.textContent = 'Mengecek jam kerja Anda'; shiftTimeEl.classList.add('is-loading'); }
    }

    // PERBAIKAN: tabel "Riwayat Absensi" ikut direset ke status loading di
    // sini juga - supaya setiap kali halaman Absensi dibuka/dibuka ULANG
    // (bukan cuma pertama kali app dimuat), user tidak sempat melihat data
    // riwayat dari kunjungan SEBELUMNYA (yang bisa saja sudah basi, mis.
    // baru saja absen tapi tabel belum ikut ter-refresh) sebelum data yang
    // baru selesai diambil dari server. Cuma manipulasi DOM biasa (tanpa
    // request/komputasi tambahan), jadi tidak menambah beban ke server.
    const historyBody = document.getElementById('attendance-history');
    if (historyBody) {
        historyBody.innerHTML = '<tr><td colspan="6"><div class="history-empty"><i class="fas fa-spinner fa-spin"></i><span>Memuat riwayat absensi...</span></div></td></tr>';
    }

    // PERBAIKAN PERFORMA: loadAttendanceHistory() (tabel Riwayat Absensi)
    // TIDAK butuh data dari pageDataPromise (checkAttendanceAccess/
    // getTodayAttendance) sama sekali (sudah dicek: _historyData cuma
    // dipakai fungsi-fungsi terkait riwayat sendiri) - jadi dijalankan
    // BERSAMAAN (Promise.all), bukan menunggu antre di belakangnya.
    //
    // [TAMBAHAN - optimasi jam sibuk] Dulu ada 2 request terpisah di sini
    // (loadAccessInfo() lalu loadTodayAttendance(), masing-masing manggil
    // server sendiri, DIBUAT BERURUTAN karena loadTodayAttendance() betul-
    // betul baca this.accessInfo untuk menentukan state 'libur'). Sekarang
    // KEDUANYA sudah didapat dari SATU pageDataPromise yang sama (ditembak
    // di awal init(), lihat catatan lengkap di atas) - _applyAccessInfo()
    // & loadTodayAttendance() di bawah TINGGAL MEMBACA hasilnya, tidak
    // memanggil server lagi masing-masing. Urutan await di sini
    // dipertahankan (bukan lagi soal antre request, tapi supaya
    // this.accessInfo sudah pasti terisi SEBELUM loadTodayAttendance()
    // membacanya - logic penentuan state-nya sendiri tidak berubah).
    await Promise.all([
        (async () => {
            const pageData = await pageDataPromise;
            this._applyAccessInfo(pageData);
            // BUGFIX (2026-08-31, lanjutan): guard yang sama seperti
            // penjelasan lengkap di bawah (setelah Promise.all ini) -
            // updateShiftInfoCard() menulis DOM langsung ("Libur" dkk) di
            // sini, SEBELUM guard di bawah sempat jalan. Tanpa guard di
            // sini juga, init() yang sudah basi (myRenderGen sudah beda)
            // tetap sempat menulis "Libur" ke kartu shift-info walau
            // akhirnya tidak lanjut me-render sisanya.
            if (myRenderGen !== this._renderGen) return;
            this.updateShiftInfoCard();
            await this.loadTodayAttendance(pageData);
        })(),
        this.loadAttendanceHistory()
    ]);

    // BUGFIX (2026-08-31, lanjutan dari catatan _pendingAction di atas):
    // confirmAttendance() (face-recognition.js) sekarang router.navigate()
    // ke sini SEBELUM absennya selesai tersimpan - yang berarti init() ini
    // (dipicu navigate itu) bisa BALAPAN membaca data ke server BARENGAN
    // dengan proses simpan yang masih berjalan. Kalau bacaan di atas
    // (loadAccessInfo/loadTodayAttendance) kebetulan SELESAI DULUAN
    // sebelum simpan-nya kelar, hasilnya masih data LAMA (belum ada
    // clockIn/dst yang baru saja diproses) - padahal begitu simpan-nya
    // benar-benar kelar, processWithVerification() SUDAH menerapkan state
    // yang BENAR sendiri lewat this.updateUI()-nya sendiri (lihat di
    // sana, juga menaikkan this._renderGen). Kalau init() ini tetap lanjut
    // me-render hasil bacaan basi di bawah, tampilan yang sudah benar itu
    // jadi KETIMPA balik jadi salah sesaat (tombol Masuk nyala lagi/muncul
    // "Hari Libur") sebelum dikoreksi lagi oleh navigate/init() kedua -
    // inilah bug "tombol/hari libur berkedip sesaat" yang dilaporkan.
    //
    // this._renderGen adalah penanda urutan "siapa yang terakhir menang
    // menerapkan tampilan" - dinaikkan tiap kali init() ini ATAU
    // processWithVerification() menerapkan hasilnya. myRenderGen di atas
    // menangkap nilainya SAAT init() ini MULAI; kalau nilainya sudah
    // BERUBAH (dinaikkan pihak lain) begitu bacaan di atas selesai, berarti
    // ada penerapan yang lebih baru sudah menang duluan - berhenti di sini,
    // JANGAN timpa balik pakai hasil bacaan basi ini.
    if (myRenderGen !== this._renderGen) return;
    this._renderGen++;

    // [TAMBAHAN - PERMINTAAN ADMIN] Data absen hari ini sudah dikonfirmasi
    // ASLI dari server sampai di titik ini (bukan lagi cache HP) - tombol
    // Masuk/Istirahat/Pulang sekarang aman ditekan. Lihat penjelasan
    // lengkap deklarasinya di awal init().
    // [PERBAIKAN 13 Nov 2026] Gabungkan absen yang masih menunggu sinkron (belum ada di
    // server) supaya tidak tampak "hilang" setelah pindah menu / refresh.
    await this._overlayPendingOffline();

    this._pageDataLoaded = true;

    this._clearHeaderLoading();
    this.initLiveClock();
    this.initButtons();
    this.renderTimeline();
    this.updateUI();

    // [TAMBAHAN 2026-09-14] Simpan hasil ASLI dari server ini ke cache HP,
    // supaya kunjungan berikutnya (hari yang sama) bisa langsung tampil
    // instan dari cache di bagian atas init() sebelum data server datang.
    this._saveAttendanceSnapshotToCache();

    // [TAMBAHAN 2026-11-10] Kartu "Sanggahan Ditolak - Absen Ulang" (tidak di-await, tidak menahan halaman).
    this._loadReAbsenSanggahan();

    // [PERBAIKAN 13 Nov 2026] Tampilkan ulang badge "menunggu sinkron" tiap halaman Absensi dibuka.
    if (typeof offlineQueue !== 'undefined' && offlineQueue._notifyChange) offlineQueue._notifyChange();
},

    // [TAMBAHAN 2026-09-14] Pasangan _readAttendanceSnapshotFromCache() di
    // bawah - lihat catatan lengkap pemakaiannya di init() di atas. Cuma
    // dipakai untuk kartu status/tombol/timeline (accessInfo+attendanceData
    // hari ini) - TIDAK termasuk tabel Riwayat Absensi (itu sudah punya
    // loading indicator sendiri yang terpisah & tidak disentuh perubahan
    // ini). Kunci cache disertai userId & tanggal HARI INI supaya otomatis
    // tidak terpakai lagi begitu gonta-ganti akun atau sudah ganti hari.
    _attendanceCacheKey() {
        const user = auth.getCurrentUser();
        if (!user) return null;
        const effectiveId = user.employeeId || user.id;
        return `absensi_snapshot_cache_${effectiveId}`;
    },

    _saveAttendanceSnapshotToCache() {
        try {
            const key = this._attendanceCacheKey();
            if (!key) return;
            const todayStr = dateTime.getLocalDate();
            storage.set(key, {
                dateStr: todayStr,
                accessInfo: this.accessInfo,
                attendanceData: this.attendanceData
            });
        } catch (e) { /* cache cuma pemanis, gagal simpan tidak masalah */ }
    },

    _readAttendanceSnapshotFromCache() {
        try {
            const key = this._attendanceCacheKey();
            if (!key) return null;
            const cached = storage.get(key);
            if (!cached || !cached.accessInfo) return null;
            const todayStr = dateTime.getLocalDate();
            if (cached.dateStr !== todayStr) return null; // beda hari, jangan dipakai
            return cached;
        } catch (e) {
            return null;
        }
    },

    // [TAMBAHAN - optimasi jam sibuk, 15 September 2026] Menggantikan
    // loadAccessInfo() yang lama - dulu fungsi ini SENDIRI yang memanggil
    // api.checkAttendanceAccess(). Sekarang tinggal fetch SATU KALI lewat
    // getAbsensiPageData() (lihat pageDataPromise di init()), dipakai ulang
    // untuk checkAttendanceAccess, getTodayAttendance, DAN badge sekaligus.
    async _loadAbsensiPageDataOnce() {
        const user = auth.getCurrentUser();
        if (!user) return null;
        const effectiveId = user.employeeId || user.id;
        try {
            const result = await api.getAbsensiPageData(effectiveId);
            if (result && result.success) return result.data;
            console.warn('getAbsensiPageData gagal:', result);
            return null;
        } catch (e) {
            console.error('Error getAbsensiPageData:', e);
            return null;
        }
    },

    // Cek jadwal & sesi absensi hari ini dari backend
    //
    // PERBAIKAN (2026-09-14): SEBELUMNYA kalau request checkAttendanceAccess
    // ini gagal (server sibuk/timeout - lihat batas 20 detik di
    // api.request(), gampang kena saat banyak karyawan buka Absensi
    // bersamaan pas jam masuk kerja, karena Apps Script Web App punya batas
    // jumlah eksekusi bersamaan) atau backend mengembalikan error, kegagalan
    // itu cuma di-console.warn/console.error - this.accessInfo TETAP null,
    // TIDAK ada penanda "ini gagal karena jaringan/server". Akibatnya kode
    // di bawah (updateShiftInfoCard, loadTodayAttendance) yang cuma mengecek
    // "!this.accessInfo" tidak bisa membedakan "server bilang hari ini
    // libur" dari "belum sempat tahu jadwalnya karena request gagal" - dua
    // kondisi itu SAMA-SAMA membuat this.accessInfo bernilai null, sehingga
    // keduanya ditampilkan sebagai "Hari Libur". Inilah akar bug "jadwal
    // berubah jadi libur" yang paling sering muncul di karyawan shift
    // Reguler - jam masuknya paling serentak (07:00-08:10), jadi paling
    // sering menumpuk request ke server di jam yang sama, paling sering kena
    // gagal/timeout ini.
    //
    // this._accessInfoFailed sekarang jadi penanda EKSPLISIT: true kalau
    // request ini gagal/timeout/error (bukan hasil resmi backend), false
    // kalau backend benar-benar sudah menjawab (baik canAccess true maupun
    // false). Dipakai oleh updateShiftInfoCard() & loadTodayAttendance() di
    // bawah untuk menampilkan pesan yang jujur ("Gagal memuat jadwal, coba
    // muat ulang") alih-alih "Hari Libur" yang menyesatkan.
    //
    // [TAMBAHAN - optimasi jam sibuk] pageData dioper dari
    // _loadAbsensiPageDataOnce() di atas (lewat pageDataPromise di init())
    // - fungsi ini sendiri TIDAK LAGI memanggil api.checkAttendanceAccess()
    // sendiri, cuma membaca hasil yang sudah didapat lewat 1 permintaan
    // gabungan. Nama fungsi & isi this.accessInfo/this._accessInfoFailed
    // yang dihasilkan PERSIS SAMA seperti sebelumnya - kode lain yang
    // membaca kedua field ini (updateShiftInfoCard, loadTodayAttendance,
    // dst) tidak perlu diubah sama sekali.
    _applyAccessInfo(pageData) {
        if (pageData && !pageData.accessError) {
            this.accessInfo = pageData.access || null;
            this._accessInfoFailed = false;
        } else {
            this.accessInfo = null;
            this._accessInfoFailed = true;
        }
    },

    // Isi kartu "Shift Anda" (nama shift + jam kerja) di bagian atas halaman
    // Absensi dari hasil checkAttendanceAccess() - supaya SELALU mengikuti
    // Jenis Jadwal karyawan yang sebenarnya (termasuk sesi Operator hasil
    // pencocokan Jadwal Jaga Operator hari ini), bukan teks statis "Pagi
    // 08:00-17:00" seperti sebelumnya.
    updateShiftInfoCard() {
        const nameEl = document.getElementById('current-shift-name');
        const timeEl = document.getElementById('current-shift-time');
        if (!nameEl || !timeEl) return;

        // PERBAIKAN (2026-09-14): dulu blok ini cuma mengecek "!this.accessInfo"
        // dan langsung menampilkan "Libur" - lihat catatan lengkap di
        // loadAccessInfo() di atas. Sekarang dicek dulu apakah accessInfo
        // memang kosong karena REQUEST-NYA GAGAL (this._accessInfoFailed),
        // bukan karena backend resmi bilang hari ini tidak ada jadwal.
        if (this._accessInfoFailed) {
            nameEl.textContent = 'Gagal memuat jadwal';
            timeEl.textContent = 'Server sedang sibuk, coba muat ulang halaman';
            return;
        }

        if (!this.accessInfo || !this.accessInfo.canAccess) {
            nameEl.textContent = this._isTidakTerjadwal() ? 'Tidak Terjadwal' : 'Libur';
            timeEl.textContent = (this.accessInfo && this.accessInfo.message) || 'Tidak ada jadwal hari ini';
            return;
        }

        nameEl.textContent = this.accessInfo.activeSessionLabel
            ? `${this._cleanShiftBaseName(this.accessInfo.shift)} ${this.accessInfo.activeSessionLabel}`
            : (this._shortShiftName(this.accessInfo.shift) || '-');

        const sessions = this.accessInfo.sessions || [];
        const masuk  = sessions.find(s => s.field === 'clockIn');
        const pulang = sessions.find(s => s.field === 'clockOut');
        timeEl.textContent = (masuk && pulang) ? `${masuk.time} - ${pulang.time}` : '-';
    },

    // [TAMBAHAN] Operator/SATPAM/TRD yang BELUM TERJADWAL (jadwal jaga bulan ini belum diatur, atau namanya
    // tidak ada di jadwal hari ini). Dipakai supaya tampilannya "Tidak Terjadwal", bukan "Libur".
    // Shift Reguler dkk (libur mingguan / tanggal merah) TIDAK kena - tetap "Libur"/"Hari Libur".
    _isTidakTerjadwal() {
        const a = this.accessInfo;
        if (!a || a.canAccess || a.holiday) return false;
        return /belum diatur admin|tidak terjadwal jaga/i.test(String(a.message || ''));
    },

    // [TAMBAHAN] Nama Jenis Jadwal untuk TAMPILAN ke karyawan: buang keterangan
    // rentang hari di belakangnya, mis. "Reguler (Sen-Kam)" -> "Reguler".
    // HANYA tampilan - nama aslinya (kunci Jenis Jadwal di menu Jadwal Shift
    // admin, dipakai di data karyawan & absensi) tidak diubah sama sekali.
    _shortShiftName(raw) {
        const s = String(raw == null ? '' : raw);
        const short = s.replace(/\s*\(\s*(?:sen(?:in)?|sel(?:asa)?|rab(?:u)?|kam(?:is)?|jum(?:at|'at)?|sab(?:tu)?|min(?:ggu)?)(?:\s*[-–,&/]\s*(?:sen(?:in)?|sel(?:asa)?|rab(?:u)?|kam(?:is)?|jum(?:at|'at)?|sab(?:tu)?|min(?:ggu)?))*\s*\)\s*$/i, '').trim();
        return short || s;
    },

    // Rapikan nama shift mentah (mis. "Operator - BNA Amuntai (3 Sesi)")
    // jadi "Operator BNA Amuntai" - buang keterangan "(N Sesi)" & tanda "-"
    // supaya enak dibaca saat digabung dengan label sesi (Pagi/Siang/Malam).
    _cleanShiftBaseName(raw) {
        return this._shortShiftName(raw)
            .replace(/\s*\(\d+\s*Sesi\)\s*/gi, ' ')
            .replace(/\s*-\s*/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    },

    // Format label shift buat kolom "Shift" di tabel Riwayat Absensi.
    // Shift multi-sesi (Operator/SATPAM dgn Pagi/Siang/Malam) tersimpan di
    // backend sebagai "Operator - BNA Amuntai (3 Sesi) - Pagi" (lihat
    // saveAttendanceData() di Attendance.gs) - di sini dirapikan jadi
    // "Operator BNA Amuntai Pagi". Shift satu sesi (mis. "TRD") yang tidak
    // punya akhiran Pagi/Siang/Malam dibiarkan apa adanya, tidak diubah.
    _formatShiftDisplay(raw) {
        const shift = String(raw || '').trim();
        if (!shift) return '-';

        const SESSION_LABELS = ['Pagi', 'Siang', 'Malam'];
        const parts = shift.split(' - ').map(p => p.trim());
        const lastPart = parts[parts.length - 1];

        if (parts.length < 2 || !SESSION_LABELS.includes(lastPart)) {
            return this._shortShiftName(shift);
        }

        const baseName = this._cleanShiftBaseName(parts.slice(0, -1).join(' - '));
        if (!baseName) return lastPart;

        // PERBAIKAN (8 Sep 2026): kalau NAMA JENIS JADWAL itu sendiri sudah
        // berakhiran kata sesi yang sama (mis. Jenis Jadwal dinamai
        // "Operator - 24 Jam Malam" lalu sesi di dalamnya JUGA dilabeli
        // "Malam" - hasil gabungan dari backend jadi "Operator - 24 Jam
        // Malam - Malam"), jangan diulang lagi jadi "... Malam Malam" di
        // tampilan - nama dasarnya saja sudah cukup mewakili sesi itu.
        const baseWords = baseName.split(' ');
        const baseLastWord = baseWords[baseWords.length - 1];
        if (baseLastWord.toLowerCase() === lastPart.toLowerCase()) {
            return baseName;
        }

        return `${baseName} ${lastPart}`;
    },

    // [TAMBAHAN - optimasi jam sibuk] Sekarang menerima pageData (hasil
    // getAbsensiPageData() dari init(), lewat _loadAbsensiPageDataOnce()) -
    // TIDAK LAGI memanggil api.getTodayAttendance() sendiri di sini.
    // getTodayAttendance() di backend TETAP dipakai APA ADANYA (dipanggil
    // dari DALAM getAbsensiPageData() di Attendance.gs) - logic penentuan
    // baris/sesi mana yang aktif di dalamnya tidak disentuh sama sekali.
    // Seluruh isi fungsi ini DI BAWAH baris `let today = ...` PERSIS SAMA
    // seperti sebelumnya, tidak diubah.
    async loadTodayAttendance(pageData) {
    const user = auth.getCurrentUser();
    if (!user) return;

    try {
        const effectiveId = user.employeeId || user.id;
            let today = (pageData && pageData.today) || {};

            today.clockIn     = today.clockIn     || null;
            today.clockOut    = today.clockOut    || null;
            today.breakStart  = today.breakStart  || null;
            today.breakEnd    = today.breakEnd    || null;

            this.attendanceData = today;
            this._activeSuratTugas = null;
            this._activeExcusedRecord = null;

            // Tentukan state
            if (today.status === 'izin' || today.status === 'cuti') {
                // Hari ini masuk rentang Izin/Cuti - dicek PALING AWAL,
                // sebelum fallback !canAccess di bawah, supaya tidak
                // ketimpa jadi 'libur' (backend sengaja set canAccess:false
                // untuk hari yang di-excuse ini, tapi itu cuma buat kunci
                // tombol absen manual - bukan berarti harus tampil sebagai
                // "libur").
                //
                // PENTING soal Sakit: beda dari Cuti/Izin Harian (baris
                // Attendance BARU dibuat setelah disetujui PENUH, jadi
                // status 'izin' di situ SELALU berarti sudah disetujui),
                // Sakit sekarang ditandai ke Attendance SAAT DIAJUKAN,
                // BELUM TENTU sudah disetujui (lihat submitIzinData di
                // Izin.gs - keringanan karena sakit tidak menentu). Jadi di
                // sini kita ambil record Izin aslinya dan cek STATUS-nya
                // yang sebenarnya (approved vs masih pending/menunggu
                // jenjang manapun) untuk menentukan warna: merah selagi
                // masih menunggu ditinjau, hijau begitu sudah disetujui
                // penuh - default ke 'excused' (hijau) kalau gagal
                // memuat/record tidak ketemu, supaya tidak macet di tampilan
                // merah selamanya hanya karena masalah jaringan sesaat.
                this.currentState = 'excused';
                try {
                    if (today.excusedRefType === 'cuti') {
                        const leaveRes = await api.getLeaves(effectiveId);
                        if (leaveRes.success) {
                            const rec = (leaveRes.data || []).find(l => String(l.id) === String(today.excusedRefId));
                            if (rec) this._activeExcusedRecord = { type: 'cuti', tanggalSelesai: rec.endDate };
                        }
                    } else {
                        const izinRes = await this._getIzinDataOnce(effectiveId);
                        if (izinRes.success) {
                            const rec = (izinRes.data || []).find(i => String(i.id) === String(today.excusedRefId));
                            if (rec) {
                                this._activeExcusedRecord = { type: 'izin', typeLabel: rec.typeLabel, tanggalSelesai: rec.dateEnd || rec.date };
                                if (rec.status && rec.status !== 'approved' && rec.status !== 'rejected') {
                                    this.currentState = 'excused-pending';
                                }
                            }
                        }
                    }
                } catch (e) { /* banner tetap tampil sebagai 'excused' (hijau), cuma tanpa tanggal selesai */ }
            } else if (this._accessInfoFailed) {
                // PERBAIKAN (2026-09-14): request checkAttendanceAccess gagal/
                // timeout (server sibuk) - BUKAN backend bilang libur. Lihat
                // catatan lengkap di loadAccessInfo(). State terpisah ini
                // supaya tombol absen TETAP dikunci sementara (aman, sama
                // seperti sebelumnya - kita memang belum tahu jadwal
                // sebenarnya), tapi pesannya jujur & tidak membuat karyawan
                // mengira hari ini libur padahal cuma server sedang sibuk.
                this.currentState = 'access-error';
            } else if ((!this.accessInfo || !this.accessInfo.canAccess) && !today.clockIn) {
                // BUGFIX (23 September 2026): SEBELUMNYA blok ini cuma cek
                // this.accessInfo.canAccess (jadwal HARI INI dari
                // checkAttendanceAccess, TIDAK tahu-menahu soal baris absen
                // yang masih berjalan/baru ditutup dari SEMALAM untuk shift
                // yang melewati tengah malam - mis. Jaga Malam, Operator
                // BNA Amuntai, Operator 24 Jam) - begitu "hari ini" (jadwal
                // baru, bukan baris yang sedang berjalan) kebetulan bukan
                // hari kerja / belum ketemu sesinya, SELURUH tampilan
                // langsung dianggap "Hari Libur" dan tombol Pulang untuk
                // sesi semalam yang masih berjalan jadi tidak pernah
                // ditampilkan sama sekali - padahal `today` (dari
                // getTodayAttendance(), yang SUDAH benar menangani kasus
                // lintas tengah malam lewat mekanismenya sendiri, TIDAK
                // disentuh di sini) jelas menunjukkan ada baris yang perlu
                // dilanjutkan. Ini akar laporan "Pulang langsung Tidak
                // Hadir/pindah ke hari berikutnya" & "sudah absen Masuk
                // tapi diminta Masuk lagi" untuk shift Jaga Malam/BNA
                // Amuntai/Operator 24 Jam. Sekarang ditambah syarat
                // `!today.clockIn` - kalau ternyata SUDAH ada baris yang
                // sedang berjalan (baris Masuk-nya sudah terisi), JANGAN
                // dianggap libur - lanjut ke pengecekan today.clockOut/
                // breakStart/clockIn di bawah seperti biasa, supaya tombol
                // Pulang (atau status yang sesuai) tetap tampil benar.
                this.currentState = 'libur';
            } else if (today.isDinasLuar) {
                this.currentState = 'dinas';
                // Ambil tanggal selesai dari record Surat Tugas-nya, untuk
                // ditampilkan di banner (lihat updateUI).
                try {
                    const stResult = await api.getSuratTugas(effectiveId);
                    if (stResult.success) {
                        this._activeSuratTugas = (stResult.data || []).find(
                            st => String(st.id) === String(today.suratTugasId)
                        ) || null;
                    }
                } catch (e) { /* banner tetap tampil, cuma tanpa tanggal selesai */ }
            } else if (today.clockOut) {
                this.currentState = 'completed';
            } else if (today.breakStart && !today.breakEnd) {
                this.currentState = 'on-break';
            } else if (today.clockIn) {
                this.currentState = 'clocked-in';
            } else {
                // Belum ada absen sama sekali hari ini (bukan libur/dinas) -
                // cek apakah ada pengajuan Izin/Sakit untuk hari ini yang
                // SUDAH DIAJUKAN tapi BELUM FINAL disetujui (masih di tahap
                // Asmen/Manajer/Direktur). Kalau ada, tampilkan sebagai
                // 'excused-pending' (merah) supaya karyawan & yang lihat
                // tahu izinnya sudah masuk, tinggal menunggu persetujuan -
                // begitu disetujui penuh, hari berikutnya (atau reload)
                // otomatis pindah ke 'excused' (hijau) lewat cek status
                // 'izin'/'cuti' di atas. TIDAK menimpa absen asli yang
                // sudah terisi (clockIn/breakStart/clockOut) - blok ini
                // cuma jalan kalau semuanya masih kosong.
                const pendingIzin = await this._checkPendingIzinToday(effectiveId);
                if (pendingIzin) {
                    this.currentState = 'excused-pending';
                    this._activeExcusedRecord = {
                        type: 'izin',
                        pending: true,
                        typeLabel: pendingIzin.typeLabel || 'Izin',
                        tanggalSelesai: pendingIzin.dateEnd || pendingIzin.date
                    };
                } else {
                    this.currentState = 'waiting';
                }
            }
        } catch (e) {
            console.error('Error loading attendance:', e);
        }
    },

    /**
     * PERBAIKAN PERFORMA: bungkus api.getIzin() supaya HANYA benar-benar
     * memanggil server SEKALI per kunjungan halaman (di-reset di init(),
     * lihat this._izinDataPromise = null di atas), lalu Promise-nya yang
     * SAMA dipakai ulang oleh siapa pun yang butuh - SEBELUMNYA ada 3
     * tempat terpisah yang masing-masing manggil api.getIzin() sendiri
     * (loadTodayAttendance, _checkPendingIzinToday, loadAttendanceHistory),
     * padahal loadTodayAttendance() & loadAttendanceHistory() jalan
     * BERSAMAAN lewat Promise.all() di init() - jadi 1x buka halaman
     * Absensi bisa memicu sheet "Izin" (yang isinya riwayat pengajuan
     * SEMUA karyawan, terus bertambah) ke-scan penuh sampai 2 kali. Dengan
     * cara ini, siapa pun yang minta duluan yang benar-benar memicu
     * request-nya - yang datang belakangan (walau di function lain) cukup
     * menunggu Promise yang sama selesai, tanpa request baru sama sekali.
     */
    async _getIzinDataOnce(effectiveId) {
        if (!this._izinDataPromise) {
            this._izinDataPromise = api.getIzin(effectiveId).catch(e => ({ success: false, error: String(e) }));
        }
        return this._izinDataPromise;
    },

    // Cari pengajuan Izin Harian milik user ini yang tanggalnya mencakup
    // HARI INI dan statusnya masih "dalam proses" (sudah diajukan, belum
    // final disetujui/ditolak) - dipakai loadTodayAttendance() untuk state
    // 'excused-pending'. Izin Keluar Kantor sengaja dilewati (itu cuma
    // keluar sebentar, bukan izin seharian - lihat _finalizeKeluarKantorApproval
    // di Izin.gs). Sakit JUGA dilewati di sini - sekarang Sakit langsung
    // ditandai ke Attendance SAAT DIAJUKAN (lihat submitIzinData di
    // Izin.gs), jadi statusnya (merah/hijau) sudah otomatis tercermin
    // lewat cek "today.status === 'izin'" di atas, tidak perlu dideteksi
    // dobel di sini (fungsi ini sekarang cuma relevan untuk Izin Harian,
    // yang baris Attendance-nya masih baru dibuat setelah disetujui
    // penuh). Logika rentang tanggalnya SAMA seperti _getIzinRange() di
    // izin.js (duplikat kecil, supaya halaman Absensi tidak perlu memuat
    // seluruh modul izin.js hanya untuk 1 fungsi ini).
    async _checkPendingIzinToday(effectiveId) {
        const PENDING_STATUSES = ['pending', 'asmen_approved', 'manajer_bidang_approved', 'manajer_approved'];
        try {
            const todayYMD = (typeof dateTime !== 'undefined' && dateTime.getLocalDate)
                ? dateTime.getLocalDate()
                : new Date().toISOString().split('T')[0];
            const izinRes = await this._getIzinDataOnce(effectiveId);
            if (!izinRes.success) return null;
            for (const rec of (izinRes.data || [])) {
                if (rec.type === 'keluar_kantor' || rec.type === 'sick') continue;
                if (PENDING_STATUSES.indexOf(rec.status) === -1) continue;
                const start = rec.date;
                let end = rec.dateEnd;
                if (!end && start) {
                    const durasi = parseInt(rec.duration, 10) || 1;
                    const d = new Date(start);
                    d.setDate(d.getDate() + durasi - 1);
                    end = d.toISOString().split('T')[0];
                }
                if (start && end && start <= todayYMD && todayYMD <= end) return rec;
            }
        } catch (e) { /* biarkan tampilan normal (waiting) kalau gagal cek */ }
        return null;
    },

    // Tampilkan catatan absen-luar-wilayah milik karyawan sendiri, lewat
    // modal view-only bersama (juga dipakai adminReports.showOutOfWilayahNote()
    // di Rekap Absensi Admin).
    showOutOfWilayahNote(date, type) {
        const r = (this._outOfWilayahMap || {})[`${date}|${type}`];
        if (!r) return;

        const modal = document.getElementById('modal-out-of-wilayah-view');
        if (!modal) {
            alert(`Catatan Absen Luar Unit Wilayah\n\n"${r.note}"`);
            return;
        }

        document.getElementById('oown-user-name').textContent = '';
        document.getElementById('oown-note-text').textContent = `"${r.note || ''}"`;
        document.getElementById('oown-status-text').textContent =
            `Unit Wilayah: ${r.unitWilayah || '-'} · Absen di: ${r.detectedOffice || '-'}`;

        modal.style.display = 'flex';
    },

    async loadAttendanceHistory() {
        try {
            const user = auth.getCurrentUser();
            if (!user) return;
            const effectiveId = user.employeeId || user.id;
            // Pakai endpoint yang sudah difilter userId DI SERVER, bukan
            // getAllAttendance() yang menarik data semua karyawan lalu
            // difilter di browser (itu penyebab history user lain sempat
            // kebaca sebelum filter jalan).
            // OPTIMASI KECEPATAN (28 September 2026): laporan luar wilayah dulu
            // baru diminta SETELAH riwayat selesai (berurutan, 2 round-trip
            // Apps Script sebelum tabel tampil). Sekarang dimulai bersamaan
            // dengan riwayat; hasilnya di-await di tempat yang sama seperti
            // sebelumnya. _getIzinDataOnce() sudah memakai Promise bersama
            // (lihat penjelasannya di bawah), jadi memulainya lebih awal aman.
            // .catch(() => null) mencegah error tak tertangani kalau jalur
            // return awal (result.success false) terpakai.
            const oowPromise = api.getOutOfWilayahReportsForUser(effectiveId).catch(() => null);
            const izinPromise = this._getIzinDataOnce(effectiveId).catch(() => null);
            // RIWAYAT TERBATAS (29 September 2026): default 6 bulan terakhir;
            // kalau karyawan ini sudah menekan "Muat riwayat lebih lama"
            // (0 = seluruh histori), refresh berikutnya ikut memuat semuanya.
            const loadedAll = this._historyLoadedAllFor === String(effectiveId);
            const result = await api.getAttendance(effectiveId, loadedAll ? 0 : undefined);
            // [DEBUG SEMENTARA - 23 September 2026] Aman dihapus/dibiarkan -
            // cuma menampilkan isi respons apa adanya di Console, supaya
            // tidak perlu bergantung pada log Apps Script (Executions) yang
            // ternyata lambat/tidak reliable untuk debugging ini.
            console.log('[DEBUG] effectiveId dikirim:', effectiveId, '| Respons getAttendance:', result);
            // BUGFIX (23 September 2026): SEBELUMNYA baris ini langsung
            // `result.data || []` tanpa mengecek result.success - kalau
            // request ini gagal (timeout, error Firestore di backend, dst),
            // backend/api.js tetap membalas objek JSON valid berisi
            // `{success:false, error:...}` (BUKAN exception yang bisa
            // ketangkap try/catch di bawah) - jadi kegagalan itu senyap
            // sekali, cuma kelihatan sebagai "Riwayat kosong" tanpa pesan
            // apa pun ke user maupun ke console. Sekarang kegagalan
            // ditampilkan lewat toast supaya ketahuan itu benar GAGAL MUAT,
            // bukan memang belum ada riwayat.
            if (!result.success) {
                console.error('Gagal memuat Riwayat Absensi:', result.error);
                toast.error(result.userMessage || 'Gagal memuat Riwayat Absensi. Coba muat ulang halaman.');
                this._historyData = [];
                this._historyOk = false;
                this._populateHistoryMonthFilter();
                this.renderHistory(this._getHistoryForSelectedMonth());
                this.renderHistoryStats(this._getHistoryForSelectedMonth());
                return;
            }
            this._historyData = (typeof PotonganAbsensi !== 'undefined') ? PotonganAbsensi.tandaiPulangTRD(result.data || []) : (result.data || []);
            this._historyHasMore = !loadedAll && !!result.hasMore;
            this._historyOk = true;
            this._jadwalSaya = {}; // muat ulang jadwal tiap riwayat disegarkan

            // [TAMBAHAN 7 Okt 2026] Tampilkan tabel SEGERA begitu riwayat siap -
            // jangan menunggu getIzin & getOutOfWilayahReportsForUser (masih lewat
            // Apps Script, bisa antre di jam sibuk). Setelah keduanya datang,
            // blok di bawah merender ulang seperti biasa (badge izin/luar wilayah
            // muncul menyusul). Kedua data itu sudah punya nilai awal aman
            // (`|| {}` / `|| []`) di tempat pemakaiannya.
            this._populateHistoryMonthFilter();
            this.renderHistory(this._getHistoryForSelectedMonth());
            this.renderHistoryStats(this._getHistoryForSelectedMonth());

            // Laporan absen luar Unit Wilayah milik karyawan ini sendiri -
            // dipakai renderHistory() untuk menandai jam yang bersangkutan
            // dengan badge "Luar Unit Wilayah", sama polanya dengan badge
            // "Luar Radius" punya adminReports (admin-reports.js).
            try {
                const oowResult = await oowPromise;
                const oowReports = (oowResult && oowResult.success) ? (oowResult.data || []) : [];
                this._outOfWilayahMap = {};
                oowReports.forEach(r => {
                    this._outOfWilayahMap[`${r.date}|${r.type}`] = r;
                });
            } catch (e) {
                console.error('Gagal memuat laporan luar wilayah:', e);
                this._outOfWilayahMap = {};
            }

            // Data Izin/Sakit milik user ini - dipakai _buildSyntheticPendingIzinRows()
            // supaya pengajuan yang MASIH PENDING (belum final disetujui,
            // jadi belum tercatat sebagai baris Attendance asli) tetap
            // kelihatan di tabel Riwayat sebagai baris merah "Menunggu
            // Persetujuan". Gagal muat pun tidak boleh menggagalkan render
            // riwayat absensi yang asli - cukup anggap tidak ada izin pending.
            try {
                const izinRes = await izinPromise;
                this._izinDataForHistory = (izinRes && izinRes.success) ? (izinRes.data || []) : [];
            } catch (e) {
                this._izinDataForHistory = [];
            }

            this._populateHistoryMonthFilter();
            this.renderHistory(this._getHistoryForSelectedMonth());
            this.renderHistoryStats(this._getHistoryForSelectedMonth());
            this._renderHistoryMoreButton();
        } catch (e) {
            console.error('Error loading history:', e);
        }
    },

    // Tombol "Muat riwayat lebih lama" - dibuat lewat JS (tidak mengubah
    // index.html), dipasang tepat di bawah tabel Riwayat. Hanya tampil kalau
    // server bilang masih ada riwayat yang lebih lama dari 6 bulan terakhir.
    _renderHistoryMoreButton() {
        const tbody = document.getElementById('attendance-history');
        const wrapper = tbody ? tbody.closest('.history-table-wrapper') : null;
        if (!wrapper) return;
        let box = document.getElementById('attendance-history-more');
        if (!this._historyHasMore) {
            if (box) box.remove();
            return;
        }
        if (box) return;
        box = document.createElement('div');
        box.id = 'attendance-history-more';
        box.style.cssText = 'padding:12px var(--spacing-md);text-align:center;font-size:0.8rem;';
        box.innerHTML =
            '<div style="margin-bottom:8px;opacity:.75;">Menampilkan 6 bulan terakhir.</div>' +
            '<button type="button" id="attendance-history-more-btn" ' +
            'style="padding:8px 14px;border:1px solid var(--border-color);border-radius:8px;background:none;cursor:pointer;font-size:0.85rem;">' +
            'Muat riwayat lebih lama</button>';
        wrapper.insertAdjacentElement('afterend', box);
        box.querySelector('#attendance-history-more-btn').addEventListener('click', (e) => {
            this.loadOlderHistory(e.currentTarget);
        });
    },

    // Ambil SELURUH histori karyawan ini (months = 0), dipanggil tombol di atas.
    async loadOlderHistory(btn) {
        const label = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; btn.textContent = 'Memuat...'; }
        try {
            const user = auth.getCurrentUser();
            if (!user) return;
            const effectiveId = user.employeeId || user.id;
            const result = await api.getAttendance(effectiveId, 0);
            if (!result || !result.success) {
                toast.error((result && result.userMessage) || 'Gagal memuat riwayat lebih lama. Coba lagi.');
                if (btn) { btn.disabled = false; btn.textContent = label; }
                return;
            }
            this._historyData = (typeof PotonganAbsensi !== 'undefined') ? PotonganAbsensi.tandaiPulangTRD(result.data || []) : (result.data || []);
            this._historyLoadedAllFor = String(effectiveId);
            this._historyHasMore = false;
            this._populateHistoryMonthFilter();
            this.renderHistory(this._getHistoryForSelectedMonth());
            this.renderHistoryStats(this._getHistoryForSelectedMonth());
            this._renderHistoryMoreButton();
        } catch (e) {
            console.error('Gagal memuat riwayat lebih lama:', e);
            if (btn) { btn.disabled = false; btn.textContent = label; }
        }
    },

    /**
     * Isi dropdown filter bulan dari bulan-bulan yang BENAR-BENAR ada di
     * data absensi user (bukan 12 bulan kalender statis - biar tidak ada
     * pilihan bulan kosong tanpa data). Default: bulan berjalan (kalau ada
     * datanya), atau bulan paling baru yang ada.
     */
    _populateHistoryMonthFilter() {
        const select = document.getElementById('attendance-history-month');
        if (!select) return;

        const monthNames = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        const months = [...new Set((this._historyData || []).map(r => (r.date || '').substring(0, 7)).filter(Boolean))];
        months.sort().reverse();

        const todayYM = (typeof dateTime !== 'undefined' && dateTime.getLocalDate) ? dateTime.getLocalDate().substring(0, 7) : '';
        if (todayYM && !months.includes(todayYM)) months.unshift(todayYM);

        const previouslySelected = select.value;
        select.innerHTML = months.map(ym => {
            const [y, m] = ym.split('-');
            return `<option value="${ym}">${monthNames[parseInt(m) - 1]} ${y}</option>`;
        }).join('');

        // Pertahankan pilihan bulan yang sedang aktif (mis. setelah absen
        // baru & tabel di-refresh) - kalau belum pernah pilih, default ke
        // bulan berjalan.
        select.value = months.includes(previouslySelected) ? previouslySelected : (todayYM || months[0] || '');

        if (!select._historyFilterBound) {
            select.addEventListener('change', () => {
                this.renderHistory(this._getHistoryForSelectedMonth());
                this.renderHistoryStats(this._getHistoryForSelectedMonth());
            });
            select._historyFilterBound = true;
        }
    },

    /**
     * Badge Hadir/Terlambat/Total di atas tabel Riwayat Absensi - persis
     * cara hitungnya sama seperti rekap Admin (admin-reports.js): status
     * 'hadir'/'ontime'/'terlambat'/'late' semua dihitung Hadir, 'terlambat'/
     * 'late' juga masuk breakdown Terlambat, Total = jumlah baris di bulan
     * yang lagi difilter.
     *
     * 'izin'/'cuti' JUGA dihitung Hadir - sama seperti Dinas Luar (yang
     * baris Attendance-nya memang sudah ditulis status:'hadir' langsung
     * oleh backend). Izin/Cuti yang sudah disetujui penuh itu bukan
     * ketidakhadiran, jadi harus ikut dihitung Hadir juga, bukan cuma
     * ditampilkan sebagai badge terpisah tanpa masuk hitungan mana pun.
     */
    renderHistoryStats(historyData) {
        const el = document.getElementById('attendance-history-stats');
        if (!el) return;

        // BUGFIX: variabel `rows` INI sebelumnya tidak pernah dideklarasikan
        // di dalam fungsi ini (dipakai langsung di baris-baris di bawah:
        // rows.filter(...), rows.length, rows.forEach(...)), padahal
        // parameternya bernama `historyData`. Akibatnya setiap pemanggilan
        // renderHistoryStats() langsung melempar ReferenceError ("rows is not
        // defined") SEBELUM sempat mengisi el.innerHTML - sehingga deretan
        // badge "Hadir / Terlambat / Hadir Terlambat / Tidak Hadir / Total"
        // di atas tabel Riwayat Absensi selalu KOSONG (tidak muncul sama
        // sekali). Error-nya tidak kelihatan karena satu pemanggilnya berada
        // di dalam .then()...catch() (lihat akhir renderHistory()) yang
        // menelan exception tersebut diam-diam.
        const rows = Array.isArray(historyData) ? historyData : [];

        // BUGFIX (17 September 2026): SEBELUMNYA totalTerlambat dihitung dari
        // r.status - status yang TERSIMPAN di baris Attendance sejak baris
        // itu pertama kali disimpan (dihitung backend, _determineStatus()).
        // Nilai ini BEKU (tidak pernah dihitung ulang) - kalau admin
        // mengubah "Batas Terlambat"/Toleransi di halaman Jadwal Shift
        // SETELAH baris itu tersimpan, atau ada bug historis di perhitungan
        // status yang sudah diperbaiki belakangan, status lama yang beku
        // itu bisa tidak lagi cocok dengan label sesi Masuk yang tampil di
        // tabel (yang SELALU dihitung ULANG langsung dari pengaturan
        // TERKINI lewat getSessionAttendanceLabel() - sama seperti
        // totalHadirTerlambat di bawah). Akibatnya badge "Terlambat" bisa
        // menunjukkan angka yang tidak ada padanannya di baris yang
        // kelihatan di tabel - persis yang dilaporkan (badge "Terlambat: 1"
        // padahal semua baris yang terlihat berlabel "Hadir Tepat Waktu").
        //
        // Sekarang totalTerlambat DIHITUNG ULANG dari sesi Masuk tiap baris
        // lewat getSessionAttendanceLabel() yang SAMA PERSIS dipakai
        // mewarnai tabel - PERSIS metode yang sudah dipakai totalHadirTerlambat
        // di bawah, supaya keduanya konsisten dan badge selalu cocok dengan
        // apa yang tampil di baris manapun. r.status (fallback lama) cuma
        // dipakai kalau shiftCfgForLate belum sempat dimuat (jarang terjadi -
        // lihat renderHistory() yang men-trigger render ulang begitu config
        // ini selesai dimuat).
        let totalTerlambat = rows.filter(r => ['terlambat', 'late'].includes(String(r.status || '').toLowerCase())).length;
        let totalHadir = rows.filter(r => ['hadir', 'ontime', 'terlambat', 'late', 'izin', 'cuti'].includes(String(r.status || '').toLowerCase())).length;
        const tidakHadirRows = this._buildTidakHadirRows(rows);
        const hariTidakHadir = tidakHadirRows.filter(r => !r._belumAbsen).length;
        // [DIUBAH 22 Desember 2026] Tanggal merah (baris "Tanggal Merah: ..." di tabel) TIDAK lagi dihitung ke badge Hadir;
        // tetap masuk Total hari. (Tab "Konsolidasi" di Export Excel Jadwal Jaga Operator tetap menghitung tanggal merah - terpisah dari badge ini.)
        const bulanDipilih = document.getElementById('attendance-history-month')?.value || '';
        const hariMerah = this._buildSyntheticLiburRows(rows, bulanDipilih, this._shiftTypesConfigFullCache || null,
            (this._holidayDatesCacheByYear || {})[bulanDipilih.split('-')[0]] || {}).filter(r => r._liburIsHoliday).length;
        const totalHari = rows.length + hariTidakHadir + hariMerah;

        // "Hadir Terlambat" - beda dari "Terlambat" di atas (yang cuma
        // merefleksikan status keseluruhan hari, pada praktiknya cuma
        // mencerminkan sesi Masuk). Di sini dihitung per KEJADIAN
        // (bukan per hari) - tiap sesi (Masuk/Istirahat/Kembali/Pulang)
        // yang kena label PERSIS "Hadir Terlambat" lewat
        // getSessionAttendanceLabel() (fungsi yang SAMA dipakai mewarnai
        // tiap sel di tabel Riwayat, lihat sessionLabel() di renderHistory)
        // dihitung +1 sendiri-sendiri - jadi kalau dalam 1 hari ada 2 sesi
        // yang telat sekaligus, badge ini bertambah +2 untuk hari itu,
        // bukan +1. PENTING: sesi Masuk yang SANGAT telat (veryLate)
        // teksnya "Terlambat" (bukan "Hadir Terlambat") - lihat
        // session-status.js - jadi harus dicek lbl.text-nya PERSIS, bukan
        // cuma flag lbl.late/lbl.veryLate (keduanya sama-sama true untuk
        // kasus veryLate, padahal labelnya beda dan tidak boleh ikut
        // kehitung sebagai "Hadir Terlambat").
        const shiftCfgForLate = this._shiftTypesConfigFullCache;
        let totalHadirTerlambat = 0;
        // [TAMBAHAN] Batas Hadir Terlambat per bulan: 1 sesi = 0,5, batas 5 (=10 sesi).
        const hadirTerlambatPerBulan = {};
        if (shiftCfgForLate) {
            totalTerlambat = 0; // dihitung ULANG di bawah - lihat BUGFIX di atas
            rows.forEach(r => {
                const statusLower = String(r.status || '').toLowerCase();
                if (!isAttendanceRowCountable(statusLower)) return;
                if (r.clockIn) {
                    const lblMasuk = getSessionAttendanceLabel(shiftCfgForLate, r.shift, r.date, 'clockIn', r.clockIn);
                    if (lblMasuk && lblMasuk.text === 'Terlambat') totalTerlambat++;
                }
                ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].forEach(field => {
                    if (!r[field]) return;
                    const lbl = getSessionAttendanceLabel(shiftCfgForLate, r.shift, r.date, field, r[field]);
                    if (lbl && lbl.text === 'Hadir Terlambat') {
                        totalHadirTerlambat++;
                        const blnKey = String(r.date || '').substring(0, 7);
                        hadirTerlambatPerBulan[blnKey] = (hadirTerlambatPerBulan[blnKey] || 0) + 1;
                    }
                    // (26 September 2026) Istirahat/Kembali yang SANGAT telat
                    // (label "Terlambat", lihat session-status.js) ikut dihitung
                    // di badge "Terlambat" - sesi Masuk sudah dihitung di atas,
                    // jadi di sini cuma breakStart/breakEnd (hindari dobel).
                    if (lbl && lbl.text === 'Terlambat' && (field === 'breakStart' || field === 'breakEnd')) totalTerlambat++;
                });
            });
        }

        // [PERBAIKAN 2026-12-21] Satu sumber hitungan dengan Rekap Absensi admin: jumlah sel Masuk/Istirahat/Kembali
        // berlabel "Terlambat" (lihat hitungTerlambatSesi() di session-status.js), supaya badge SELALU sama dengan yang tampil di tabel.
        {
            const tlLabel = (typeof hitungTerlambatSesi === 'function') ? hitungTerlambatSesi(shiftCfgForLate, rows, false) : null;
            if (tlLabel !== null) totalTerlambat = tlLabel;
        }

        // [TAMBAHAN] "Tidak Hadir" - sesi yang otomatis ditandai literal
        // teks ini oleh backend saat masih kosong lewat batas waktu (lihat
        // Attendance.gs) - dihitung per KEJADIAN sesi, sama pola dengan
        // totalHadirTerlambat di atas. Sesi yang ditandai "Hadir (Kendala
        // Teknis)" (sanggahan disetujui - lihat Sanggahanabsensi.gs) atau
        // "SPK" (Surat Perintah Kerja disetujui - lihat Spk.gs) dihitung
        // sebagai Hadir juga, ditambahkan ke totalHadir yang sudah dihitung
        // di atas.
        let totalTidakHadir = 0;
        let totalTerlewat = 0; // [22 Des 2026] sesi tidak diabsen pada hari yang sudah ada absennya (bukan "Tidak Hadir")
        rows.forEach(r => {
            const adaAbsenHari = ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].some(f => r[f] && r[f] !== 'Tidak Hadir');
            // BUGFIX (6 Oktober 2026): badge "Hadir" dihitung per HARI.
            // SEBELUMNYA tiap sesi "Hadir (Kendala Teknis)"/"SPK" ditambahkan
            // +1 sendiri-sendiri ke totalHadir, padahal harinya sudah ikut
            // terhitung lewat r.status di atas - 1 hari dengan 2 sesi
            // Kendala Teknis jadi terhitung 3x (Total 2 hari tapi Hadir 4).
            // Sekarang hari yang BELUM terhitung lewat status cuma
            // ditambah +1 (paling banyak sekali per hari), dan hari yang
            // sudah terhitung tidak ditambah lagi.
            const sudahTerhitungHadir = ['hadir', 'ontime', 'terlambat', 'late', 'izin', 'cuti'].includes(String(r.status || '').toLowerCase());
            let adaSesiHadirKhusus = false;
            ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].forEach(field => {
                const val = r[field];
                if (val === 'Tidak Hadir') { if (adaAbsenHari) totalTerlewat++; else totalTidakHadir++; }
                else if (val === 'Hadir (Kendala Teknis)' || val === 'SPK') adaSesiHadirKhusus = true;
            });
            if (adaSesiHadirKhusus && !sudahTerhitungHadir) totalHadir++;
        });

        totalTidakHadir += hariTidakHadir;

        el.innerHTML = `
            <span style="background:#d1fae5;color:#065f46;padding:3px 10px;border-radius:20px;font-weight:500;">Hadir: ${totalHadir}</span>
            <span style="background:#fef3c7;color:#92400e;padding:3px 10px;border-radius:20px;font-weight:500;">Terlambat: ${totalTerlambat}</span>
            <span style="background:#FFE4D6;color:#C2410C;padding:3px 10px;border-radius:20px;font-weight:500;">Hadir Terlambat: ${totalHadirTerlambat}</span>
            <span style="background:#FEE2E2;color:#B91C1C;padding:3px 10px;border-radius:20px;font-weight:500;">Tidak Hadir: ${totalTidakHadir}</span>
            ${totalTerlewat ? `<span style="background:#F1F5F9;color:#475569;padding:3px 10px;border-radius:20px;font-weight:500;" title="Sesi yang terlewat (tidak diabsen) pada hari yang sudah ada absennya">Terlewat: ${totalTerlewat}</span>` : ''}
            <span style="background:#e0e7ff;color:#3730a3;padding:3px 10px;border-radius:20px;font-weight:500;">Total: ${totalHari} hari</span>
            ${this._kuotaSayaBadgesHtml()}
            ${this._potonganBadgeHtml(totalTerlambat, totalTidakHadir + totalTerlewat, [...rows, ...tidakHadirRows])}
            ${Object.values(hadirTerlambatPerBulan).some(n => n * 0.5 > 5) ? '<div style="flex-basis:100%;"><span title="Batas Hadir Terlambat: 5 kali per bulan (1 sesi = 0,5)" style="display:inline-flex;align-items:center;gap:4px;background:#FEE2E2;color:#B91C1C;padding:2px 8px;border-radius:20px;font-weight:600;font-size:0.68rem;"><i class="fas fa-exclamation-circle"></i>Hadir Terlambat sudah melebihi batas per bulan</span></div>' : ''}
        `;
    },

    // [TAMBAHAN 2026-12-18] Data untuk badge "Estimasi Potongan": profil karyawan (jabatan/status pekerjaan),
    // daftar izin, dan kuota Izin Harian - dimuat SEKALI di latar belakang, lalu badge digambar ulang.
    _muatKonteksPotongan() {
        const user = auth.getCurrentUser();
        if (!user) return;
        const id = String(user.employeeId || user.id);
        if (this._potonganCtx && this._potonganCtx.id === id) return;
        if (this._potonganCtxLoading === id) return;
        this._potonganCtxLoading = id;
        Promise.all([
            api.getKaryawanDetail(id).catch(() => null),
            this._getIzinDataOnce(id).catch(() => null),
            api.getIzinHarianBalance(id).catch(() => null),
            api.getLeaveBalance(id).catch(() => null)
        ]).then(([det, izin, bal, cuti]) => {
            this._potonganCtx = {
                id,
                emp: (det && det.success && det.data) ? det.data : { jabatan: user.jabatan, role: user.role, shift: user.shift },
                izin: (izin && izin.success) ? (izin.data || []) : [],
                cuti: (cuti && cuti.success) ? cuti.data : null,
                izinSaldo: (bal && bal.success) ? bal.data : null,
                kuota: (bal && bal.success && bal.data && Number.isFinite(Number(bal.data.kuota))) ? Number(bal.data.kuota) : 2
            };
            this.renderHistoryStats(this._getHistoryForSelectedMonth());
        }).catch(() => { /* badge potongan saja yang tidak tampil */ })
          .finally(() => { this._potonganCtxLoading = null; });
    },

    _potonganBadgeHtml(totalTerlambat, totalTidakHadir, rows) {
        if (typeof PotonganAbsensi === 'undefined') return '';
        this._muatKonteksPotongan();
        const c = this._potonganCtx;
        if (!c) return '';
        const select = document.getElementById('attendance-history-month');
        const bulan = select ? select.value : '';
        const cek = (d) => !bulan || d.startsWith(bulan);
        return PotonganAbsensi.badgeHtml(c.emp, PotonganAbsensi.sesuaikanTRD(c.emp, {
            terlambat: totalTerlambat,
            tidakHadir: totalTidakHadir,
            keluarKantor: PotonganAbsensi.sesiKeluarKantor(rows, cek),
            izinLebih: PotonganAbsensi.izinLebih(c.izin, c.id, c.kuota, cek)
        }, rows, cek, this._shiftTypesConfigFullCache));
    },

    // Baris "Tidak Hadir" / "Belum absen" dari jadwal wajib - sumber & aturan sama dengan Rekap Absensi admin.
    _buildTidakHadirRows(historyData) {
        const user = auth.getCurrentUser();
        const month = document.getElementById('attendance-history-month')?.value || '';
        if (!user || !month || !this._historyOk) return [];
        // Bulan yang riwayatnya belum termuat penuh dilewati, supaya tidak salah dianggap Tidak Hadir.
        const awal = (this._historyData || []).map(r => String(r.date || '')).filter(Boolean).sort()[0] || '';
        if (this._historyHasMore && month <= awal.substring(0, 7)) return [];
        const data = this._muatJadwalSaya(month);
        if (!data) return [];
        const ada = new Set([...(historyData || []), ...this._buildSyntheticPendingIzinRows(historyData || [], month)].map(r => r.date));
        return data.wajib.filter(d => d.startsWith(month) && !ada.has(d))
            .map(d => ({ date: d, shift: user.shift || '', _syntheticTidakHadir: true, _belumAbsen: d === data.today }));
    },

    // Jadwal wajib & tanggal merah yang tetap hari kerja milik user ini untuk 1 bulan (dicache).
    // Kalau belum ada: dimuat di latar belakang (hasil null), lalu tabel & badge digambar ulang.
    _muatJadwalSaya(month) {
        const user = auth.getCurrentUser();
        if (!user || !month) return null;
        const id = String(user.employeeId || user.id);
        const key = id + '|' + month;
        if (!this._jadwalSaya) this._jadwalSaya = {};
        const data = this._jadwalSaya[key];
        if (data === undefined) {
            this._jadwalSaya[key] = null; // sedang dimuat
            const [y, m] = month.split('-').map(Number);
            const akhir = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
            api.getJadwalWajibRekap(`${month}-01`, akhir).then(res => {
                if (!res || res.success === false || !res.data || !res.data.byUser) { delete this._jadwalSaya[key]; return; }
                this._jadwalSaya[key] = { wajib: res.data.byUser[id] || [], today: res.data.today || '', masukLibur: (res.data.masukLibur || {})[id] || [] };
                this.renderHistory(this._getHistoryForSelectedMonth());
                this.renderHistoryStats(this._getHistoryForSelectedMonth());
            }).catch(() => { delete this._jadwalSaya[key]; });
            return null;
        }
        return data;
    },

    // Badge Sisa Cuti & Sisa Izin, tampilannya sama dengan admin.
    _kuotaSayaBadgesHtml() {
        const c = this._potonganCtx;
        if (!c) return '';
        const mk = (ic, label, q) => {
            if (!q) return '';
            const habis = q.sisa <= 0;
            return `<span title="Terpakai ${q.terpakai} dari ${q.kuota} hari tahun ini" style="background:${habis ? '#FEE2E2' : '#CCFBF1'};color:${habis ? '#B91C1C' : '#0F766E'};padding:3px 10px;border-radius:20px;font-weight:500;"><i class="fas ${ic}" style="margin-right:4px;"></i>${label}: ${q.sisa}/${q.kuota}</span>`;
        };
        return mk('fa-umbrella-beach', 'Sisa Cuti', c.cuti) + mk('fa-file-alt', 'Sisa Izin', c.izinSaldo);
    },

    _getHistoryForSelectedMonth() {
        const select = document.getElementById('attendance-history-month');
        const selectedMonth = select ? select.value : '';
        const _data = (typeof PotonganAbsensi !== 'undefined' && this._shiftTypesConfigFullCache)
            ? PotonganAbsensi.tandaiTerlewat(this._historyData || [], this._shiftTypesConfigFullCache)
            : (this._historyData || []);
        if (!selectedMonth) return _data;
        return _data.filter(r => (r.date || '').startsWith(selectedMonth));
    },

    /**
     * Bikin baris SEMU (bukan dari data Attendance asli) untuk tanggal yang
     * SUDAH LEWAT di bulan yang lagi ditampilkan, tapi memang tidak ada
     * jadwal absen sama sekali - HANYA untuk tanggal merah nasional (lihat
     * checkAttendanceAccess() di Attendance.gs) - HANYA utk jadwal
     * dayGroups biasa, rosterCheck dilewati total karena Operator/SATPAM/
     * dst memang tidak punya konsep "libur tetap".
     *
     * PERBAIKAN: baris libur MINGGUAN (Sabtu/Minggu dkk sesuai
     * dayGroup.libur karyawan) SENGAJA TIDAK DIBUATKAN baris lagi di sini -
     * dulu ditampilkan sebagai baris "Libur (Sabtu)"/"Libur (Minggu)" di
     * tabel Riwayat Absensi, sekarang dihapus supaya hari libur mingguan
     * yang rutin & terjadi berulang setiap minggu itu tidak lagi memenuhi
     * tabel Riwayat Absensi. Tanggal merah (hari libur NASIONAL, jarang &
     * tidak rutin) tetap ditampilkan seperti sebelumnya karena informasinya
     * tetap relevan untuk diketahui user.
     */
    _buildSyntheticLiburRows(existingRows, selectedMonth, shiftTypesConfigFull, holidayDatesForYear) {
        if (!selectedMonth || !shiftTypesConfigFull) return [];

        const user = auth.getCurrentUser();
        const myShift = user?.shift || '';
        const shiftConfig = shiftTypesConfigFull[myShift];
        if (!shiftConfig || shiftConfig.rosterCheck) return [];

        const [yearStr, monthStr] = selectedMonth.split('-');
        const year = parseInt(yearStr, 10);
        const month = parseInt(monthStr, 10); // 1-12
        if (!year || !month) return [];

        const existingDates = new Set(existingRows.map(r => r.date));
        // [PERBAIKAN 2026-12-24] Non-Reguler yang terjadwal jaga di tanggal merah: hari kerja biasa.
        const masukLibur = new Set((this._muatJadwalSaya(selectedMonth) || {}).masukLibur || []);
        const lastDay = new Date(year, month, 0).getDate();
        const rows = [];

        for (let day = 1; day <= lastDay; day++) {
            const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            // (21 Des 2026) Tanggal merah yang BELUM tiba ikut ditampilkan (langsung semua libur di bulan itu).
            if (existingDates.has(dateStr)) continue;  // sudah ada baris asli (absen/Izin/Cuti/dll)
            if (masukLibur.has(dateStr)) continue;     // terjadwal jaga: bukan libur bagi user ini

            const holidayName = (holidayDatesForYear || {})[dateStr];
            if (!holidayName) continue; // bukan tanggal merah - lewati (termasuk libur mingguan biasa)

            rows.push({
                date: dateStr,
                shift: myShift,
                _syntheticLibur: true,
                _liburLabel: 'Tanggal Merah: ' + holidayName,
                _liburIsHoliday: true
            });
        }
        return rows;
    },

    /**
     * Bikin baris SEMU (merah, "Menunggu Persetujuan") untuk hari-hari di
     * bulan yang ditampilkan yang tercakup pengajuan Izin Harian MILIK USER
     * INI yang MASIH PENDING (belum final disetujui/ditolak) - supaya
     * begitu karyawan mengajukan izin, langsung kelihatan di tabel Riwayat
     * meski belum ada baris Attendance asli untuk tanggal itu (baris
     * Attendance baru ditulis backend SETELAH disetujui penuh - lihat
     * _markAttendanceRangeAsExcused di Attendance.gs). Begitu disetujui,
     * baris asli sudah ada (existingRows mencakup tanggal itu) sehingga
     * baris semu ini otomatis tidak dibuat lagi (lihat existingDates.has()
     * di bawah) - tidak akan pernah dobel dengan baris hijau yang sudah
     * final. Izin Keluar Kantor sengaja dilewati (bukan izin seharian).
     * Sakit JUGA dilewati di sini - Sakit sekarang punya baris Attendance
     * ASLI sejak DIAJUKAN (bukan baru muncul setelah disetujui - lihat
     * submitIzinData di Izin.gs), jadi warnanya (merah/hijau) sudah
     * ditentukan langsung dari baris asli itu di renderHistory() di bawah,
     * tidak perlu baris semu lagi untuk Sakit.
     */
    _buildSyntheticPendingIzinRows(existingRows, selectedMonth) {
        const izinList = this._izinDataForHistory || [];
        if (!selectedMonth || !izinList.length) return [];

        const PENDING_STATUSES = ['pending', 'asmen_approved', 'manajer_bidang_approved', 'manajer_approved'];
        const existingDates = new Set(existingRows.map(r => r.date));
        const [yearStr, monthStr] = selectedMonth.split('-');
        const monthStart = `${yearStr}-${monthStr}-01`;
        const lastDay = new Date(parseInt(yearStr, 10), parseInt(monthStr, 10), 0).getDate();
        const monthEnd = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
        const user = auth.getCurrentUser();
        const myShift = user?.shift || '';

        const rows = [];
        izinList.forEach(rec => {
            if (rec.type === 'keluar_kantor' || rec.type === 'sick') return;
            if (PENDING_STATUSES.indexOf(rec.status) === -1) return;

            const start = rec.date;
            let end = rec.dateEnd;
            if (!end && start) {
                const durasi = parseInt(rec.duration, 10) || 1;
                const d = new Date(start);
                d.setDate(d.getDate() + durasi - 1);
                end = d.toISOString().split('T')[0];
            }
            if (!start || !end) return;
            // Lewati kalau rentangnya sama sekali tidak beririsan dengan bulan ini
            if (end < monthStart || start > monthEnd) return;

            for (let d = new Date(Math.max(new Date(start), new Date(monthStart))); d <= new Date(Math.min(new Date(end), new Date(monthEnd))); d.setDate(d.getDate() + 1)) {
                const dateStr = d.toISOString().split('T')[0];
                if (existingDates.has(dateStr)) continue; // sudah ada baris asli (mis. sudah disetujui)
                rows.push({
                    date: dateStr,
                    shift: myShift,
                    _syntheticPendingIzin: true,
                    _pendingIzinLabel: rec.typeLabel || 'Izin'
                });
            }
        });
        return rows;
    },

    // Ambil daftar tanggal merah 1 tahun (dicache per tahun) - dipanggil
    // dari renderHistory(), pola sama seperti cache shiftTypesConfigFull di
    // bawah: kalau belum ada, muat dulu lalu render ULANG.
    _ensureHolidayDatesForYear(year) {
        if (!this._holidayDatesCacheByYear) this._holidayDatesCacheByYear = {};
        if (this._holidayDatesCacheByYear[year] || this._holidayDatesFetchingYear === year) return;
        this._holidayDatesFetchingYear = year;
        api.getHolidayDates(year).then(res => {
            this._holidayDatesCacheByYear[year] = (res && res.success && res.data) ? res.data : {};
            this._holidayDatesFetchingYear = null;
            this.renderHistory(this._getHistoryForSelectedMonth());
            this.renderHistoryStats(this._getHistoryForSelectedMonth());
        }).catch(() => { this._holidayDatesFetchingYear = null; });
    },

    renderHistory(historyData) {
    const tbody = document.getElementById('attendance-history');
    if (!tbody) return;

    // Judul kolom "Istirahat"/"Kembali" ikut label sesi breakStart/breakEnd
    // dari shift AKTIF karyawan saat ini (this._getSessions()) - BUKAN per
    // baris, karena satu tabel Riwayat ini bisa memuat banyak tanggal
    // dengan Jenis Jadwal berbeda-beda (mis. karyawan pernah pindah shift).
    // Kalau shift aktif tidak punya label khusus (atau belum termuat),
    // jatuh balik ke teks bawaan "Istirahat"/"Kembali".
    const historyTable = tbody.closest('table');
    if (historyTable) {
        const breakStartTh = historyTable.querySelector('thead th:nth-child(4)');
        const breakEndTh = historyTable.querySelector('thead th:nth-child(5)');
        const sesiBreakStart = this._getSessions().find(s => s.field === 'breakStart');
        const sesiBreakEnd = this._getSessions().find(s => s.field === 'breakEnd');
        if (breakStartTh) breakStartTh.textContent = (sesiBreakStart && sesiBreakStart.label) ? sesiBreakStart.label : 'Istirahat';
        if (breakEndTh) breakEndTh.textContent = (sesiBreakEnd && sesiBreakEnd.label) ? sesiBreakEnd.label : 'Kembali';
    }

    const shiftTypesConfigFull = this._shiftTypesConfigFullCache || null;
    const selectedMonth = document.getElementById('attendance-history-month')?.value || '';
    const selectedYear = selectedMonth.split('-')[0];
    if (selectedYear) this._ensureHolidayDatesForYear(selectedYear);
    const holidayDatesForYear = (this._holidayDatesCacheByYear || {})[selectedYear] || {};

    const liburRows = this._buildSyntheticLiburRows(historyData, selectedMonth, shiftTypesConfigFull, holidayDatesForYear);
    const pendingIzinRows = this._buildSyntheticPendingIzinRows(historyData, selectedMonth);
    const tidakHadirRows = this._buildTidakHadirRows(historyData);
    const combinedData = [...historyData, ...liburRows, ...pendingIzinRows, ...tidakHadirRows].sort((a, b) => String(b.date).localeCompare(String(a.date)));

    if (combinedData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6"><div class="history-empty"><i class="fas fa-calendar-day"></i><span>Belum ada riwayat absensi di bulan ini.</span></div></td></tr>';
        return;
    }

    const months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'];
    const todayYMD = (typeof dateTime !== 'undefined' && dateTime.getLocalDate) ? dateTime.getLocalDate() : '';

    tbody.innerHTML = combinedData.map(record => {
        // Format tanggal
        const [y, m, d] = (record.date || '').split('-');
        // [DIUBAH 2026-11-09] Ditambah nama hari (mis. "Senin, 09 Nov 2026"); hari dihitung dari tanggal
        // (UTC) supaya tidak terpengaruh zona waktu perangkat. Gaya kecilnya di absensi-modern.css (.hist-day).
        const hariNama = (y && m && d)
            ? ['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'][new Date(Date.UTC(parseInt(y), parseInt(m)-1, parseInt(d))).getUTCDay()]
            : '';
        const dateStr = (y && m && d) ? `<span class="hist-day">${hariNama}</span> ${d} ${months[parseInt(m)-1]} ${y}` : '-';
        const isToday = todayYMD && record.date === todayYMD;

        // Hari terjadwal tanpa absen (lihat _buildTidakHadirRows).
        if (record._syntheticTidakHadir) {
            let isi;
            if (record._belumAbsen) {
                isi = '<td colspan="4" style="text-align:center;"><span style="background:#FEF3C7;color:#92400E;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;"><i class="fas fa-clock"></i> Belum absen</span></td>';
            } else {
                // TRD & Operator 24 Jam hanya sesi Masuk & Pulang.
                const duaSesi = /^(trd\b|operator\s*-?\s*24\s*jam)/i.test(String(record.shift || '').trim());
                const badge = '<span style="display:inline-block;white-space:nowrap;background:#FEE2E2;color:#B91C1C;padding:4px 10px;border-radius:20px;font-weight:600;font-size:0.72rem;"><i class="fas fa-user-xmark"></i> Tidak Hadir</span>';
                isi = [0, 1, 2, 3].map(i => `<td>${duaSesi && (i === 1 || i === 2) ? '–' : badge}</td>`).join('');
            }
            return `
                <tr${isToday ? ' class="row-today"' : ''}>
                    <td>${dateStr}${isToday ? '<span class="today-tag">Hari Ini</span>' : ''}</td>
                    <td style="font-size:0.82rem;">${this._formatShiftDisplay(record.shift)}</td>
                    ${isi}
                </tr>
            `;
        }

        // Baris SEMU libur/tanggal merah (lihat _buildSyntheticLiburRows di
        // atas) - tampilkan badge tunggal merentang 4 kolom sesi, bukan jam
        // satu-satu (karena memang tidak ada jam sama sekali hari itu).
        if (record._syntheticLibur) {
            const bg = record._liburIsHoliday ? '#FEE2E2' : '#FEF3C7';
            const fg = record._liburIsHoliday ? '#B91C1C' : '#92400E';
            const icon = record._liburIsHoliday ? 'fa-flag' : 'fa-bed';
            return `
                <tr${isToday ? ' class="row-today"' : ''}>
                    <td>${dateStr}${isToday ? '<span class="today-tag">Hari Ini</span>' : ''}</td>
                    <td style="font-size:0.82rem;">${this._formatShiftDisplay(record.shift)}</td>
                    <td colspan="4" style="text-align:center;">
                        <span style="background:${bg};color:${fg};padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                            <i class="fas ${icon}"></i> ${record._liburLabel}
                        </span>
                    </td>
                </tr>
            `;
        }

        // Baris SEMU Izin/Sakit yang MASIH PENDING (lihat
        // _buildSyntheticPendingIzinRows di atas) - merah, beda dari baris
        // Izin/Cuti yang SUDAH disetujui (hijau, lihat isExcused di bawah).
        if (record._syntheticPendingIzin) {
            return `
                <tr${isToday ? ' class="row-today"' : ''}>
                    <td>${dateStr}${isToday ? '<span class="today-tag">Hari Ini</span>' : ''}</td>
                    <td style="font-size:0.82rem;">${this._formatShiftDisplay(record.shift)}</td>
                    <td colspan="4" style="text-align:center;">
                        <span style="background:#FEE2E2;color:#B91C1C;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                            <i class="fas fa-hourglass-half"></i> ${record._pendingIzinLabel} - Menunggu Persetujuan
                        </span>
                        <br><small style="color:#B91C1C;font-weight:600;font-size:0.7rem;">Menunggu ditinjau</small>
                    </td>
                </tr>
            `;
        }

        const statusLower = String(record.status || '').toLowerCase();

        // Baris Izin/Cuti - PENTING soal Sakit: beda dari Cuti/Izin Harian
        // (baris Attendance baru dibuat SETELAH disetujui penuh, jadi
        // status 'izin'/'cuti' di situ SELALU berarti sudah disetujui),
        // Sakit sekarang ditandai ke Attendance SAAT DIAJUKAN (lihat
        // submitIzinData di Izin.gs) - jadi baris berstatus 'izin' BELUM
        // TENTU sudah disetujui. Di sini kita cek record Izin aslinya
        // (this._izinDataForHistory, sudah dimuat di loadAttendanceHistory)
        // untuk tahu status SEBENARNYA: merah "Menunggu ditinjau" selagi
        // belum approved/rejected, hijau "Sudah ditinjau" begitu approved.
        const isExcused = statusLower === 'izin' || statusLower === 'cuti';
        if (isExcused) {
            let isPendingRow = false;
            if (record.excusedRefType === 'izin' && record.excusedRefId) {
                const linkedIzin = (this._izinDataForHistory || []).find(i => String(i.id) === String(record.excusedRefId));
                if (linkedIzin && linkedIzin.status && linkedIzin.status !== 'approved' && linkedIzin.status !== 'rejected') {
                    isPendingRow = true;
                }
            }

            if (isPendingRow) {
                return `
                    <tr${isToday ? ' class="row-today"' : ''}>
                        <td>${dateStr}${isToday ? '<span class="today-tag">Hari Ini</span>' : ''}</td>
                        <td style="font-size:0.82rem;">${this._formatShiftDisplay(record.shift)}</td>
                        <td colspan="4" style="text-align:center;">
                            <span style="background:#FEE2E2;color:#B91C1C;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                <i class="fas fa-hourglass-half"></i> ${record.clockIn || 'Izin'} - Menunggu Persetujuan
                            </span>
                            <br><small style="color:#B91C1C;font-weight:600;font-size:0.7rem;">Menunggu ditinjau</small>
                        </td>
                    </tr>
                `;
            }

            return `
                <tr${isToday ? ' class="row-today"' : ''}>
                    <td>${dateStr}${isToday ? '<span class="today-tag">Hari Ini</span>' : ''}</td>
                    <td style="font-size:0.82rem;">${this._formatShiftDisplay(record.shift)}</td>
                    <td colspan="4" style="text-align:center;">
                        <span style="background:#D1FAE5;color:#065F46;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                            <i class="fas fa-check-circle"></i> ${record.clockIn || (statusLower === 'cuti' ? 'Cuti' : 'Izin')}
                        </span>
                        <br><small style="color:#065F46;font-weight:600;font-size:0.7rem;">Sudah ditinjau</small>
                    </td>
                </tr>
            `;
        }

        // 4 sesi kosong semua (tidak clockIn/breakStart/breakEnd/clockOut
        // sama sekali) - dianggap "Tidak Hadir".
        const allSessionsEmpty = !record.clockIn && !record.breakStart && !record.breakEnd && !record.clockOut;

        // Status PER SESI ("Hadir Tepat Waktu"/"Hadir Terlambat") - dihitung
        // pakai jadwal shift hari itu (lihat session-status.js). null kalau
        // nilainya bukan jam (mis. hari Izin/Cuti) atau jam target-nya tidak
        // ketemu - fallback tidak nampilkan apa-apa (biar jamnya apa adanya).
        // [TAMBAHAN] Sesi yang disanggah & belum diputuskan Admin tampil
        // "Menunggu Approval" (kuning), bukan teks hijau biasa.
        // [22 Des 2026] "Tidak Hadir" hanya untuk hari tanpa absen sama sekali; sesi yang tidak diabsen pada hari
        // yang sudah ada absennya (mis. Masuk ada, Pulang tidak) tampil "Terlewat".
        const adaAbsenHari = ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].some(f => record[f] && record[f] !== 'Tidak Hadir');
        const sesiText = (v) => v === 'Menunggu Approval'
            ? '<span style="color:#D97706;font-weight:600;"><i class="fas fa-hourglass-half"></i> Menunggu Approval</span>'
            : (v === 'Tidak Hadir' && adaAbsenHari
                ? '<span style="color:#B45309;font-weight:600;"><i class="fas fa-hourglass-end"></i> Terlewat</span>'
                : (v || '–'));

        // [TAMBAHAN 2026-11-10] Sesi yang diabsen ulang setelah sanggahan ditolak: SELALU "Terlambat"; kalau
        // absen ulangnya di hari yang BEDA dari tanggal absen, tambah catatan "Absen ulang tgl ...".
        const reInfo = this._parseReAbsenInfo(record.reAbsenInfo);
        const sessionLabel = (field, actualValue) => {
            if (!actualValue) return '';
            const re = reInfo[field];
            if (re && re.date && actualValue !== 'Menunggu Approval' && actualValue !== 'Tidak Hadir') {
                const beda = String(re.date) !== String(record.date);
                return `<br><small style="color:#DC2626;font-weight:600;font-size:0.7rem;">Terlambat</small>`
                    + (beda ? `<br><small class="hist-reabsen-note" style="color:var(--text-muted);font-size:0.64rem;">Absen ulang tgl ${this._fmtTanggalPendek(re.date)}</small>` : '');
            }
            const lbl = getSessionAttendanceLabel(shiftTypesConfigFull, record.shift, record.date, field, actualValue);
            if (!lbl) return '';
            // PERBAIKAN: status "Terlambat" (sudah lewat batas toleransi -
            // lihat getSessionAttendanceLabel di session-status.js) dikasih
            // warna merah biar beda dari "Hadir Terlambat" (masih dalam
            // toleransi, kuning) - supaya level keterlambatannya kelihatan
            // jelas, bukan cuma beda teks.
            const color = lbl.veryLate ? '#DC2626' : (lbl.late ? '#D97706' : '#059669');
            return `<br><small style="color:${color};font-weight:600;font-size:0.7rem;">${lbl.text}</small>`;
        };

        const clockInCell = allSessionsEmpty
            ? '<span style="color:#EF4444;font-weight:600;">Tidak Hadir</span>'
            : `${sesiText(record.clockIn)}${sessionLabel('clockIn', record.clockIn)}`;

        // Badge "Luar Unit Wilayah" - muncul kalau ada laporan tersimpan
        // untuk tanggal+sesi ini (lihat this._outOfWilayahMap di
        // loadAttendanceHistory()). Klik untuk lihat isi catatannya lewat
        // modal view-only yang sama dipakai admin (#modal-out-of-wilayah-view).
        const oowBadge = (type) => {
            const r = (this._outOfWilayahMap || {})[`${record.date}|${type}`];
            if (!r) return '';
            return `<br><span onclick="absensi.showOutOfWilayahNote('${record.date}', '${type}')" style="display:inline-block;margin-top:2px;background:#FDE68A;color:#92400E;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;"><i class="fas fa-map-signs"></i> Luar Unit Wilayah <i class="fas fa-circle-info" style="font-size:0.6rem;"></i></span>`;
        };

        return `
            <tr${isToday ? ' class="row-today"' : ''}>
                <td>${dateStr}${isToday ? '<span class="today-tag">Hari Ini</span>' : ''}</td>
                <td style="font-size:0.82rem;">${this._formatShiftDisplay(record.shift)}</td>
                <td style="font-weight:600;color:#10b981;">${clockInCell}${oowBadge('clockIn')}</td>
                <td style="color:var(--text-muted);">${sesiText(record.breakStart)}${sessionLabel('breakStart', record.breakStart)}${oowBadge('breakStart')}</td>
                <td style="color:var(--text-muted);">${sesiText(record.breakEnd)}${sessionLabel('breakEnd', record.breakEnd)}${oowBadge('breakEnd')}</td>
                <td style="font-weight:600;color:#EF4444;">${sesiText(record.clockOut)}${sessionLabel('clockOut', record.clockOut)}${oowBadge('clockOut')}</td>
            </tr>
        `;
    }).join('');

    // [TAMBAHAN] Label tiap kolom sesi (Masuk/Istirahat/Kembali/Pulang) dicatat
    // di atribut data-label, supaya tampilan kartu di HP (css/absensi.css) bisa
    // menampilkan judul kolom di atas tiap jam. Tidak berpengaruh di desktop.
    if (historyTable) {
        const ths = Array.from(historyTable.querySelectorAll('thead th')).map(th => th.textContent.trim());
        tbody.querySelectorAll('tr').forEach(tr => {
            Array.from(tr.children).forEach((td, i) => {
                if (td.colSpan === 1 && ths[i]) td.setAttribute('data-label', ths[i]);
            });
        });
    }

    // Konfigurasi jam per Jenis Jadwal (buat hitung status per sesi di atas,
    // dan buat badge "Hadir Terlambat" di renderHistoryStats) - dimuat
    // SEKALI lalu di-cache, kalau belum ada cache-nya, muat dulu lalu
    // render ULANG supaya label per sesi & badge-nya langsung muncul benar
    // tanpa perlu ganti bulan/reload manual. PERBAIKAN: renderHistoryStats()
    // ikut dipanggil ulang di sini juga (sebelumnya cuma renderHistory()) -
    // tanpa ini, badge "Hadir Terlambat" kepakai nilai 0 yang sempat
    // dihitung SEBELUM config ini selesai dimuat, dan tidak pernah
    // dihitung ulang lagi walau tabelnya sendiri sudah benar.
    if (!this._shiftTypesConfigFullCache) {
        getShiftTypesConfigFull().then(config => {
            this._shiftTypesConfigFullCache = config;
            this.renderHistory(historyData);
            this.renderHistoryStats(historyData);
        }).catch(() => { /* biarkan tampil tanpa label per sesi kalau gagal dimuat */ });
    }
},

    _toMinutes(timeStr) {
        if (!timeStr) return 0;
        const parts = String(timeStr).replace('.', ':').split(':');
        return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
    },

    // Cek apakah tombol sesi tertentu sudah boleh diakses berdasarkan jam
    //
    // PERBAIKAN (2026-09-05): SEBELUMNYA baris pertama function ini ("if
    // (nowMin >= openMin) return true") langsung membandingkan jam MENTAH
    // 0-23:59, tanpa peduli sesi ini bagian shift yang MELEWATI TENGAH
    // MALAM atau tidak. Untuk sesi seperti Pulang shift Malam/SATPAM/
    // Operator (opensAt dini hari, mis. "04:45", padahal Masuk-nya malam
    // sebelumnya jam "20:45") ini SALAH: begitu karyawan selesai Masuk jam
    // 21:xx malam, nowMin (1260-an) SUDAH otomatis >= openMin Pulang
    // (285) secara angka mentah - padahal jam beneran belum sampai sama
    // sekali - jadi tombol Pulang langsung kebaca "sudah buka" cuma
    // beberapa menit setelah Masuk. Inilah akar bug "tombol Pulang shift
    // Malam/SATPAM/Operator terbuka sebelum waktunya" yang dilaporkan -
    // dan efek lanjutannya, karyawan yang melihat tombol Pulang SELALU
    // "menyala" sepanjang shift jadi tidak punya sinyal jelas kapan
    // harusnya benar-benar Pulang, salah satu penyebab sesi Pulang sering
    // "terlewat"/tidak pernah ditekan sampai shift berakhir.
    //
    // Sekarang: sesi SELAIN Masuk (Istirahat/Selesai Istirahat/Pulang)
    // dibandingkan sebagai "menit sejak Masuk mulai bisa absen" untuk
    // KEDUA sisi (jam target sesi & jam sekarang) - bukan jam mentah -
    // supaya urutannya SELALU benar baik sebelum maupun sesudah tengah
    // malam, berapa kali pun. Sesi Masuk sendiri (atau kalau data sesi
    // Masuk tidak ketemu) TETAP pakai logika lama (dibanding jam mentah +
    // perpanjangan "masih kelanjutan shift semalam" berdasar jam Pulang) -
    // TIDAK diubah - supaya karyawan yang telat Masuk (mis. jam 01:00,
    // shift Malam belum berakhir sampai jam Pulang) tetap bisa Masuk
    // seperti sebelumnya.
    _isSessionOpen(opensAt) {
        if (!opensAt) return true;
        const now = dateTime.now();
        const nowMin = this._getWitaMinutesOfDay(now);
        const openMin = this._toMinutes(opensAt);

        const sessions = this._getSessions();
        const masuk = sessions.find(s => s.field === 'clockIn');
        const masukOpenMin = (masuk && masuk.opensAt) ? this._toMinutes(masuk.opensAt) : null;

        // Sesi Masuk itu sendiri (opensAt yang dicek PERSIS opensAt Masuk),
        // atau data sesi Masuk tidak ketemu - perilaku SAMA seperti
        // sebelumnya, tidak diubah.
        if (masukOpenMin == null || openMin === masukOpenMin) {
            if (nowMin >= openMin) return true;

            // Sesi yang melewati tengah malam (mis. Malam 23:00-08:00) -
            // begitu WITA sudah masuk hari baru, "jam sekarang" (nowMin)
            // jadi kecil lagi, sedangkan "mulai bisa absen" sesi semalam
            // (openMin) masih besar (mis. 22:45), jadi perbandingan mentah
            // di atas SELALU salah kebaca "belum buka" walau sesinya
            // masih berlangsung. Dicek pakai jam target Pulang (clockOut)
            // sesi yang sama: kalau target Pulang-nya LEBIH KECIL dari
            // opensAt ini (tandanya pulangnya di hari berikutnya,
            // melewati tengah malam) DAN sekarang masih SEBELUM jam
            // Pulang itu, sesi ini dianggap MASIH BUKA (kelanjutan dari
            // semalam), bukan "belum buka".
            const pulang = sessions.find(s => s.field === 'clockOut');
            if (pulang && pulang.time) {
                const pulangMin = this._toMinutes(pulang.time);
                if (pulangMin < openMin && nowMin < pulangMin) {
                    // BUGFIX (6 Oktober 2026): kalau backend bilang jendela
                    // dini hari ini bukan untuk Masuk (sesi yang sama
                    // terjadwal HARI INI & tidak ada baris yang sedang
                    // berjalan - lihat blockMorningClockIn di
                    // checkAttendanceAccess()), Masuk baru buka pada
                    // opensAt-nya (mis. malam ini), bukan pagi ini.
                    if (this.accessInfo && this.accessInfo.blockMorningClockIn) return false;
                    return true;
                }
            }
            return false;
        }

        // Sesi Istirahat/Selesai Istirahat/Pulang - bandingkan sebagai
        // menit sejak Masuk mulai bisa absen (lihat penjelasan di atas).
        const offsetFromMasuk = function (min) {
            return ((min - masukOpenMin) % 1440 + 1440) % 1440;
        };
        return offsetFromMasuk(nowMin) >= offsetFromMasuk(openMin);
    },

    // "Jam:menit sekarang" (dalam total menit sejak 00:00) tapi dihitung
    // eksplisit pakai timezone WITA (Asia/Makassar) - BUKAN
    // now.getHours()/now.getMinutes() native yang ikut timezone
    // PERANGKAT/browser karyawan (belum tentu WITA kalau setelan zona
    // waktu HP-nya kebetulan bukan WITA). dateTime.now() sendiri sudah
    // benar (disinkron ke jam server, kebal dari jam HP diubah-ubah),
    // tapi getHours()/getMinutes() di JS selalu mengikuti timezone
    // perangkat saat membaca Date, jadi perlu dikunci manual ke WITA di
    // sini - pola sama seperti _getDayOfWeekSafe() di backend
    // (Attendance.gs).
    _getWitaMinutesOfDay(date) {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Makassar',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        }).formatToParts(date);
        const hh = parseInt((parts.find(p => p.type === 'hour') || {}).value, 10) || 0;
        const mm = parseInt((parts.find(p => p.type === 'minute') || {}).value, 10) || 0;
        return hh * 60 + mm;
    },

    // [PERBAIKAN 2026-12-17] Pulang sesi lintas tengah malam (mis. Malam): jam buka dihitung backend dari
    // Masuk yang sebenarnya (accessInfo.pulangBukaAt, epoch ms). true = Pulang BELUM boleh.
    _pulangTerkunciWaktu() {
        const t = this.accessInfo && Number(this.accessInfo.pulangBukaAt);
        return !!t && dateTime.now().getTime() < t;
    },

    // Sesi antara dianggap lewat bila sesi BERIKUTNYA sudah buka melebihi toleransi.
    // Samakan dengan _TOLERANSI_SESI_MENIT di Attendance.gs.
    _isSessionExpired(field) {
        const TOLERANSI_SESI_MENIT = 2;
        const sessions = this._getSessions();
        const i = sessions.findIndex(s => s.field === field);
        const next = i >= 0 ? sessions[i + 1] : null;
        const masuk = sessions.find(s => s.field === 'clockIn');
        if (!next || !next.opensAt || !masuk || !masuk.opensAt) return false;
        const sejakMasuk = min => ((min - this._toMinutes(masuk.opensAt)) % 1440 + 1440) % 1440;
        return sejakMasuk(this._getWitaMinutesOfDay(dateTime.now())) >= sejakMasuk(this._toMinutes(next.opensAt)) + TOLERANSI_SESI_MENIT;
    },

    // Siang 2 (breakEnd) ditahan selama Siang (breakStart) masih kosong dan belum lewat toleransi.
    _isAfterBreakLocked() {
        return this._getSessions().some(s => s.field === 'breakStart')
            && !(this.attendanceData || {}).breakStart
            && !this._isSessionExpired('breakStart');
    },

    // Ambil sesi hari ini dari accessInfo
    _getSessions() {
        const sessions = (this.accessInfo && this.accessInfo.sessions) ? this.accessInfo.sessions : [];
        // [2026-12-29] Pulang tanpa "Mulai Bisa Absen" memakai jam Pulang, supaya tombolnya tidak menyala begitu Masuk.
        return sessions.map(s => (s.field === 'clockOut' && !s.opensAt) ? { ...s, opensAt: s.time } : s);
    },

    // Cek apakah shift hari ini punya sesi istirahat
    _hasBreak() {
        return this._getSessions().some(s => s.field === 'breakStart');
    },

    // Lepas status "memuat" (class is-loading) dari jam, tanggal, & kartu
    // Shift - dipanggil di init() begitu data asli dari server datang.
    _clearHeaderLoading() {
        ['live-clock', 'live-date', 'current-shift-name', 'current-shift-time'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.classList.remove('is-loading');
        });
    },

    // [TAMBAHAN 2026-10-30] Badge info sesi berikutnya di kartu Shift. Sebelum jam buka: "<Sesi> baru
    // bisa dimulai pukul HH:MM" + hitung mundur; setelah buka: hijau "<Sesi> sudah bisa dimulai".
    // Dipanggil dari updateUI() dan tiap detik dari jam live (isi hanya diganti kalau teksnya berubah).
    _renderNextSessionChip(force) {
        const el = document.getElementById('shift-next-session');
        if (!el) return;
        const sesi = this._nextSessionInfo;
        if (!sesi) {
            if (el.style.display !== 'none') { el.style.display = 'none'; el.innerHTML = ''; }
            this._nextChipKey = '';
            return;
        }

        const isOpen = this._isSessionOpen(sesi.opensAt);
        let sub;
        if (isOpen) {
            sub = `Sejak pukul ${sesi.opensAt}`;
        } else {
            let diff = this._toMinutes(sesi.opensAt) - this._getWitaMinutesOfDay(dateTime.now());
            if (diff < 0) diff += 24 * 60; // dibuka setelah lewat tengah malam
            const jam = Math.floor(diff / 60), mnt = diff % 60;
            if (diff <= 0) sub = 'Sebentar lagi';
            else if (jam === 0) sub = `${mnt} menit lagi`;
            else sub = mnt ? `${jam} jam ${mnt} menit lagi` : `${jam} jam lagi`;
        }

        const key = [sesi.label, sesi.opensAt, isOpen ? 1 : 0, sub].join('|');
        if (!force && key === this._nextChipKey && el.style.display !== 'none') return;
        this._nextChipKey = key;

        el.innerHTML = '';
        el.classList.toggle('is-open', isOpen);

        const ic = document.createElement('span');
        ic.className = 'sn-ic';
        ic.innerHTML = `<i class="fas ${isOpen ? 'fa-lock-open' : 'fa-lock'}"></i>`;

        const txt = document.createElement('span');
        txt.className = 'sn-txt';
        const title = document.createElement('span');
        title.className = 'sn-title';
        const strong = document.createElement('b');
        if (isOpen) {
            strong.textContent = sesi.label;
            title.appendChild(strong);
            title.appendChild(document.createTextNode(' sudah bisa dimulai'));
        } else {
            title.appendChild(document.createTextNode(`${sesi.label} baru bisa dimulai pukul `));
            strong.textContent = sesi.opensAt;
            title.appendChild(strong);
        }
        const subEl = document.createElement('span');
        subEl.className = 'sn-sub';
        subEl.textContent = sub;
        txt.appendChild(title);
        txt.appendChild(subEl);

        el.appendChild(ic);
        el.appendChild(txt);
        el.style.display = 'inline-flex';
    },

    initLiveClock() {
        if (this.liveClockInterval) clearInterval(this.liveClockInterval);

        const update = () => {
            const clockEl = document.getElementById('live-clock');
            const dateEl  = document.getElementById('live-date');
            if (clockEl) clockEl.innerHTML = dateTime.getCurrentTime() +
                ' <span style="font-size:.38em;font-weight:700;letter-spacing:.05em;opacity:.7;vertical-align:middle">' + dateTime.TZ_LABEL + '</span>';
            if (dateEl)  dateEl.textContent  = dateTime.getCurrentDate();
            if (this._nextSessionInfo) this._renderNextSessionChip();
            // Segarkan tombol tepat saat ada sesi yang baru lewat, tanpa perlu reload.
            const lewat = ['breakStart', 'breakEnd'].map(f => this._isSessionExpired(f)).join();
            if (this._lewatKey !== undefined && this._lewatKey !== lewat) this.updateUI();
            this._lewatKey = lewat;
        };
        update();
        this.liveClockInterval = setInterval(update, 1000);
    },

    initButtons() {
    const map = {
        'btn-clock-in':    () => this.handleClockIn(),
        'btn-break':       () => this.handleBreak(),
        'btn-after-break': () => this.handleAfterBreak(),
        'btn-clock-out':   () => this.handleClockOut(),
    };
    Object.entries(map).forEach(([id, fn]) => {
        const btn = document.getElementById(id);
        if (btn) {
            // Hapus event listener lama sebelum tambah baru
            const newBtn = btn.cloneNode(true);
            btn.parentNode.replaceChild(newBtn, btn);
            newBtn.addEventListener('click', (e) => { e.preventDefault(); fn(); });
        }
    });
},

    // ==== AKUN DEMO PRESENTASI ====
    // Username "demo" (lihat DEMO_ACCOUNT_USERNAMES di Auth.gs backend) -
    // dipakai supaya saat presentasi: (1) absen tetap bisa dilakukan walau
    // belum upload foto profil dan SELALU lolos, (2) absen masuk/istirahat/
    // pulang TIDAK pernah benar-benar tersimpan ke Google Sheets (lihat
    // saveAttendance di bawah) sehingga bisa dicoba berulang kali tanpa
    // mengotori data asli. Hapus blok ini (dan bagian terkait di
    // saveAttendance) atau ganti username-nya kalau fitur demo sudah tidak
    // diperlukan lagi.
    _isDemoAccount() {
        const user = auth.getCurrentUser();
        return !!(user && String(user.username || '').trim().toLowerCase() === 'demo');
    },

    // Cek apakah karyawan yang sedang login sudah upload foto profil.
    // Foto profil dipakai sebagai acuan pencocokan wajah (lihat
    // face-recognition.js _getReferenceDescriptor) - kalau belum ada,
    // pencocokan wajah otomatis di-skip (fail-open) sehingga siapa saja
    // bisa absen memakai akun tsb. Makanya karyawan diwajibkan upload
    // foto profil dulu sebelum diizinkan absen.
    _hasProfilePhoto() {
        const user = auth.getCurrentUser();
        return !!(user && user.avatar);
    },

    // [TAMBAHAN - PERMINTAAN ADMIN, 17 September 2026] "User yang tidak
    // paham itu sering langsung pencet tombol Masuk padahal masih
    // loading, dan Riwayat juga masih loading" - dipanggil PALING AWAL di
    // setiap handleClockIn/handleBreak/handleAfterBreak/handleClockOut di
    // bawah, SEBELUM pengecekan apa pun yang lain (termasuk sebelum baca
    // this.attendanceData, yang saat halaman baru dibuka bisa saja masih
    // berisi tampilan SEMENTARA dari cache HP - lihat cachedSnapshot &
    // this._pageDataLoaded di init()). Kalau data ASLI dari server belum
    // selesai dikonfirmasi, tombol memang SENGAJA masih dibiarkan
    // kelihatan aktif (supaya halaman tetap terasa responsif begitu
    // dibuka - lihat catatan performa 2026-09-14), tapi KLIK-nya
    // dicegat di sini dengan pesan yang jelas, bukan diteruskan diam-diam
    // memakai data yang belum tentu masih berlaku.
    _blockIfPageStillLoading() {
        if (!this._pageDataLoaded) {
            toast.warning('Halaman masih memuat data absensi Anda, mohon tunggu sebentar sebelum menekan tombol absen.');
            return true;
        }
        return false;
    },

    // PERBAIKAN (29 September 2026): pada shift yang MELEWATI TENGAH MALAM
    // (Masuk malam, Pulang pagi - mis. Jaga Malam dengan sesi Masuk -> Malam
    // -> Malam 2 -> Pulang), tombol Pulang ikut menyala begitu sesi Malam
    // muncul/terbuka, sehingga karyawan bisa menekan Pulang padahal sesi
    // Malam/Malam 2 belum diabsen. Sekarang Pulang baru bisa ditekan setelah
    // SEMUA sesi antara (breakStart/breakEnd) terisi. Balikin label sesi
    // antara pertama yang belum terisi (dipakai untuk pesan), atau null kalau
    // Pulang boleh ditekan. Shift yang TIDAK melewati tengah malam (Reguler,
    // Jumat, TRD, dst) atau tidak punya sesi antara TIDAK terpengaruh -
    // fungsi ini selalu balikin null untuk mereka.
    _getPulangBlockingSession() {
        const sessions = this._getSessions();
        const masuk  = sessions.find(s => s.field === 'clockIn');
        const pulang = sessions.find(s => s.field === 'clockOut');
        if (!masuk || !masuk.opensAt || !pulang || !pulang.time) return null;

        // [2026-12-29] Berlaku untuk semua shift: Istirahat & Kembali harus terisi atau sudah lewat sebelum Pulang.

        const d = this.attendanceData || {};
        const pending = sessions.find(s =>
            (s.field === 'breakStart' || s.field === 'breakEnd') && !d[s.field] && !this._isSessionExpired(s.field)
        );
        return pending ? (pending.label || 'sesi sebelumnya') : null;
    },

    // Balikin true (dan tampilkan notifikasi + arahkan ke halaman Profil)
    // kalau user belum punya foto profil, supaya pemanggil bisa langsung
    // "return" tanpa lanjut membuka kamera/face-recognition.
    _blockIfNoProfilePhoto() {
        // Akun demo: lewati wajib foto profil - pencocokan wajah otomatis
        // fail-open (lolos) karena memang tidak ada foto acuan.
        if (this._isDemoAccount()) return false;
        if (!this._hasProfilePhoto()) {
            toast.warning('Anda belum mengupload foto profil. Silakan upload foto profil terlebih dahulu sebelum melakukan absensi.');
            router.navigate('profile');
            return true;
        }
        return false;
    },

    handleClockIn() {
        if (this._blockIfPageStillLoading()) return;
        if (this.attendanceData.clockIn) return;

        // BUGFIX (2026-08-31): sejak face-recognition.js confirmAttendance()
        // langsung router.navigate('absensi') begitu wajah terverifikasi
        // (foto+simpan ke server dilanjutkan di LATAR BELAKANG setelahnya -
        // lihat catatan di sana), ada celah waktu singkat di mana halaman
        // Absensi ini sempat memuat ulang data dari server (this.init(),
        // yang baca) SEBELUM proses simpan absen sebelumnya (yang tulis,
        // lebih lambat karena termasuk upload foto ke Drive) benar-benar
        // selesai. Kalau baca-nya keburu selesai duluan dengan data yang
        // masih basi, this.attendanceData.clockIn di atas bisa kebaca
        // kosong lagi walau sebenarnya absen SEDANG diproses - guard di
        // atas saja jadi tidak cukup. this._pendingAction diset di
        // confirmAttendance() SEBELUM navigate, dan baru dibersihkan
        // setelah proses simpan itu selesai (berhasil ataupun gagal) -
        // TIDAK ikut ke-reset oleh init() (lihat deklarasinya di atas),
        // jadi guard ini tetap berlaku sepanjang celah waktu tsb.
        if (this._pendingAction) {
            toast.warning('Absen sebelumnya masih diproses, mohon tunggu sebentar...');
            return;
        }

        // Cek portal sudah buka?
        const sesiMasuk = this._getSessions().find(s => s.field === 'clockIn');
        if (sesiMasuk && !this._isSessionOpen(sesiMasuk.opensAt)) {
            toast.warning(`Portal absen masuk baru dibuka pukul ${sesiMasuk.opensAt}`);
            return;
        }

        if (this._blockIfNoProfilePhoto()) return;

        router.navigate('face-recognition');
        setTimeout(() => { if (window.faceRecognition) window.faceRecognition.init('clock-in'); }, 100);
    },

    handleBreak() {
        if (this._blockIfPageStillLoading()) return;
        if (!this.attendanceData.clockIn || this.attendanceData.breakStart) return;
        // BUGFIX (2026-08-31): lihat catatan lengkap di handleClockIn() di atas.
        if (this._pendingAction) {
            toast.warning('Absen sebelumnya masih diproses, mohon tunggu sebentar...');
            return;
        }

        if (this._isSessionExpired('breakStart')) {
            toast.warning('Sesi ini sudah lewat dan dianggap Tidak Hadir');
            return;
        }

        const sesi = this._getSessions().find(s => s.field === 'breakStart');
        if (sesi && !this._isSessionOpen(sesi.opensAt)) {
            toast.warning(`Absen istirahat baru dibuka pukul ${sesi.opensAt}`);
            return;
        }

        if (this._blockIfNoProfilePhoto()) return;

        router.navigate('face-recognition');
        setTimeout(() => { if (window.faceRecognition) window.faceRecognition.init('break'); }, 100);
    },

    handleAfterBreak() {
        if (this._blockIfPageStillLoading()) return;
        if (!this.attendanceData.clockIn || (!this.attendanceData.breakStart && !this._getSessions().some(s => s.field === 'breakEnd')) || this.attendanceData.breakEnd) return;
        // BUGFIX (2026-08-31): lihat catatan lengkap di handleClockIn() di atas.
        if (this._pendingAction) {
            toast.warning('Absen sebelumnya masih diproses, mohon tunggu sebentar...');
            return;
        }

        if (this._isSessionExpired('breakEnd')) {
            toast.warning('Sesi ini sudah lewat dan dianggap Tidak Hadir');
            return;
        }

        const sesi = this._getSessions().find(s => s.field === 'breakEnd');
        if (sesi && !this._isSessionOpen(sesi.opensAt)) {
            toast.warning(`Absen setelah istirahat baru dibuka pukul ${sesi.opensAt}`);
            return;
        }

        if (this._isAfterBreakLocked()) {
            const sebelum = this._getSessions().find(s => s.field === 'breakStart');
            toast.warning(`Absen ${sebelum.label || 'sesi sebelumnya'} dulu, atau tunggu sampai sesi itu lewat (2 menit)`);
            return;
        }

        if (this._blockIfNoProfilePhoto()) return;

        router.navigate('face-recognition');
        setTimeout(() => { if (window.faceRecognition) window.faceRecognition.init('after-break'); }, 100);
    },

    handleClockOut() {
        if (this._blockIfPageStillLoading()) return;
        if (!this.attendanceData.clockIn || this.attendanceData.clockOut) return;
        // BUGFIX (2026-08-31): lihat catatan lengkap di handleClockIn() di atas.
        if (this._pendingAction) {
            toast.warning('Absen sebelumnya masih diproses, mohon tunggu sebentar...');
            return;
        }

        // Jika ada sesi istirahat, harus selesai dulu
        // BUGFIX (2026-09-07): sebelumnya dicek pakai this._hasBreak() yang
        // cuma memastikan sesi breakStart ("Istirahat") ada di jadwal - TIDAK
        // ikut memastikan sesi breakEnd ("Istirahat Masuk"/"Selesai
        // Istirahat") juga ada. Kalau shift cuma didefinisikan sampai
        // breakStart saja (breakEnd belum ditambahkan admin di Jadwal Shift -
        // lihat laporan shift Operator - 24 Jam Pagi/Malam, awalnya cuma 3
        // sesi: Masuk/Istirahat/Pulang), begitu breakStart terisi, guard ini
        // tetap menuntut breakEnd terisi padahal TIDAK ADA tombol/sesi
        // breakEnd sama sekali untuk mengisinya (lihat hasAfterBreak di
        // updateButtonStates di bawah) - Pulang jadi terkunci permanen.
        // Sekarang dicek dulu apakah sesi breakEnd memang ada di jadwal yang
        // sedang berlaku sebelum menuntutnya harus terisi.
        const hasBreakEndSession = this._getSessions().some(s => s.field === 'breakEnd');
        if (hasBreakEndSession && this.attendanceData.breakStart && !this.attendanceData.breakEnd && !this._isSessionExpired('breakEnd')) {
            toast.warning('Selesaikan absen istirahat masuk terlebih dahulu');
            return;
        }

        // PERBAIKAN (29 September 2026): lihat _getPulangBlockingSession().
        const sesiPenghalangPulang = this._getPulangBlockingSession();
        if (sesiPenghalangPulang) {
            toast.warning(`Selesaikan absen ${sesiPenghalangPulang} terlebih dahulu sebelum Pulang`);
            return;
        }

        const sesi = this._getSessions().find(s => s.field === 'clockOut');
        if (sesi && !this._isSessionOpen(sesi.opensAt)) {
            toast.warning(`Absen pulang baru dibuka pukul ${sesi.opensAt}`);
            return;
        }
        if (this._pulangTerkunciWaktu()) {
            toast.warning(`Absen pulang baru dibuka pukul ${this.accessInfo.pulangBukaJam || (sesi && sesi.opensAt) || ''}`);
            return;
        }

        if (this._blockIfNoProfilePhoto()) return;

        router.navigate('face-recognition');
        setTimeout(() => { if (window.faceRecognition) window.faceRecognition.init('clock-out'); }, 100);
    },

    // =====================================================================
    // [TAMBAHAN 2026-11-10] ABSEN ULANG SETELAH SANGGAHAN DITOLAK
    // Admin menolak sanggahan -> sesi tetap "Tidak Hadir" -> kartu #reabsen-sanggahan-card muncul di
    // halaman Absensi -> karyawan tekan "Absen Ulang" -> verifikasi wajah+lokasi (halaman face-recognition
    // yang SAMA dengan absen biasa) -> processWithVerification() mengenali konteksnya lewat
    // faceRecognition._reAbsenCtx dan memanggil backend reAbsenSanggahanAbsensi() (jam server, status
    // Terlambat), BUKAN saveAttendance(). Alur absen biasa tidak berubah.
    // =====================================================================
    _escHtml(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },

    _fmtTanggalPendek(ymd) {
        const [y, m, d] = String(ymd || '').split('-');
        const months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'];
        return (y && m && d) ? `${d} ${months[parseInt(m, 10) - 1]} ${y}` : '-';
    },

    _parseReAbsenInfo(v) {
        if (!v) return {};
        if (typeof v === 'object') return v;
        try { return JSON.parse(String(v)) || {}; } catch (e) { return {}; }
    },

    async _loadReAbsenSanggahan() {
        try {
            const user = auth.getCurrentUser();
            if (!user) return;
            const effectiveId = user.employeeId || user.id;
            const res = await api.getSanggahanReAbsen(effectiveId);
            this._renderReAbsenCard((res && res.success && Array.isArray(res.data)) ? res.data : []);
        } catch (e) {
            // gagal memuat = kartu disembunyikan saja, tidak mengganggu halaman Absensi
            this._renderReAbsenCard([]);
        }
    },

    _renderReAbsenCard(items) {
        const card = document.getElementById('reabsen-sanggahan-card');
        if (!card) return;
        if (!items || !items.length) {
            card.style.display = 'none';
            card.innerHTML = '';
            return;
        }
        const rows = items.map(it => {
            const note = it.rejectedNote ? ` &middot; Catatan Admin: &ldquo;${this._escHtml(it.rejectedNote)}&rdquo;` : '';
            const action = it.canNow
                ? `<button type="button" class="reabsen-btn" onclick="absensi.handleReAbsen('${this._escHtml(it.sanggahanId)}','${this._escHtml(it.field)}')"><i class="fas fa-rotate-right"></i> Absen Ulang</button>`
                : `<span class="reabsen-wait"><i class="fas fa-lock"></i> Absen sesi sebelumnya dulu</span>`;
            return `<div class="reabsen-item">
                <div class="reabsen-info">
                    <strong>${this._fmtTanggalPendek(it.date)} &middot; ${this._escHtml(it.label)}</strong>
                    <small>Batas absen ulang ${this._escHtml(it.deadline)}${note}</small>
                </div>
                ${action}
            </div>`;
        }).join('');
        card.innerHTML = `
            <div class="reabsen-head">
                <span class="reabsen-ic"><i class="fas fa-triangle-exclamation"></i></span>
                <div>
                    <strong>Sanggahan Absensi Ditolak</strong>
                    <small>Silakan absen ulang. Absen ulang akan tercatat Terlambat.</small>
                </div>
            </div>
            <div class="reabsen-list">${rows}</div>`;
        card.style.display = 'block';
    },

    handleReAbsen(sanggahanId, field) {
        if (this._blockIfPageStillLoading()) return;
        if (this._pendingAction) {
            toast.warning('Absen sebelumnya masih diproses, mohon tunggu sebentar...');
            return;
        }
        const actionMap = { clockIn: 'clock-in', breakStart: 'break', breakEnd: 'after-break', clockOut: 'clock-out' };
        const action = actionMap[field];
        if (!action) return;
        if (this._blockIfNoProfilePhoto()) return;

        router.navigate('face-recognition');
        setTimeout(() => {
            if (window.faceRecognition) {
                window.faceRecognition.init(action);
                // Diset SETELAH init() (init() mereset konteks ini - lihat face-recognition.js)
                window.faceRecognition._reAbsenCtx = { sanggahanId: String(sanggahanId), field };
            }
        }, 100);
    },

    async _processReAbsen(ctx, verificationData) {
        if (window.faceRecognition) window.faceRecognition._reAbsenCtx = null;
        try {
            const user = auth.getCurrentUser();
            const effectiveId = user ? (user.employeeId || user.id) : null;
            const v = verificationData || {};
            const res = await api.reAbsenSanggahanAbsensi({
                userId: effectiveId,
                sanggahanId: ctx.sanggahanId,
                field: ctx.field,
                verificationPhoto: v.photo || '',
                verificationLocation: v.location || '',
                verificationTimestamp: v.timestamp || '',
                faceMatchScore: (v.faceMatchScore !== undefined && v.faceMatchScore !== null) ? v.faceMatchScore : '',
                faceMatchFlag: v.faceMatchFlag || false
            });
            if (!res || !res.success) {
                toast.error((res && res.error) || 'Absen ulang gagal disimpan. Silakan coba lagi.');
                router.navigate('absensi');
                return { success: false };
            }
            const d = res.data || {};
            toast.success(d.sameDay
                ? 'Absen ulang berhasil - tercatat Terlambat.'
                : `Absen ulang tgl ${this._fmtTanggalPendek(d.date)} berhasil - tercatat Terlambat.`);
            await Promise.all([this._loadReAbsenSanggahan(), this.loadAttendanceHistory()]);
            return { success: true };
        } catch (e) {
            toast.error('Absen ulang gagal disimpan. Periksa koneksi lalu coba lagi.');
            return { success: false };
        }
    },

    async processWithVerification(action, verificationData, baseAttendanceData) {
        // [TAMBAHAN 2026-11-10] Absen ulang sanggahan yang ditolak - lihat _processReAbsen().
        // Konteksnya diisi handleReAbsen() & direset tiap faceRecognition.init(), jadi absen biasa tidak terpengaruh.
        const reAbsenCtx = window.faceRecognition && window.faceRecognition._reAbsenCtx;
        if (reAbsenCtx) return this._processReAbsen(reAbsenCtx, verificationData);

        // PENTING: pakai dateTime.now() (jam server), BUKAN new Date() (jam
        // HP) - supaya jam yang tercatat sebagai clockIn/clockOut/dst tidak
        // bisa dikelabui dengan mengubah setting jam/tanggal di HP.
        const now     = dateTime.now();
        const timeStr = dateTime.formatTime(now);

        // BUGFIX (2026-08-31): sejak face-recognition.js confirmAttendance()
        // langsung router.navigate('absensi') SEBELUM memanggil fungsi ini
        // (lihat catatan di sana), this.attendanceData DI SINI SUDAH KETIMPA
        // KOSONG oleh this.init() (dipicu navigate itu, me-reset
        // this.attendanceData = {} sebelum fungsi async ini sempat jalan) -
        // termasuk field "date" yang WAJIB ada di payload (tanpanya backend
        // menolak dengan error mentah "userId and date are required", dan
        // absennya SAMA SEKALI TIDAK tersimpan meski karyawan sudah melihat
        // "Wajah Terverifikasi"). baseAttendanceData adalah snapshot
        // this.attendanceData yang diambil face-recognition.js SEBELUM
        // navigate tsb - pakai itu sebagai dasar payload kalau dikirim,
        // fallback ke this.attendanceData (perilaku lama) kalau tidak ada
        // (mis. dipanggil dari alur lain di masa depan).
        //
        // Susun data absen dulu ke variabel terpisah (BUKAN langsung ke
        // this.attendanceData/this.currentState). Kalau backend menolak
        // (misal di luar radius kantor), UI tidak boleh kadung menampilkan
        // "berhasil" padahal datanya tidak benar-benar tersimpan.
        const payload = { ...(baseAttendanceData || this.attendanceData) };
        switch (action) {
            case 'clock-in':    payload.clockIn    = timeStr; break;
            case 'break':       payload.breakStart = timeStr; break;
            case 'after-break': payload.breakEnd   = timeStr; break;
            case 'clock-out':   payload.clockOut   = timeStr; break;
        }
        // [PERCEPATAN 28 Des 2026] Foto verifikasi HANYA dikirim saat Masuk - server memang membuangnya untuk
        // Istirahat/Kembali/Pulang (lihat saveAttendanceData di Attendance.gs), jadi mengirimnya cuma memperlambat
        // (foto bisa sampai 500 KB). Kuncinya DIHAPUS, bukan dikosongkan, supaya foto Masuk yang sudah tersimpan tidak tertimpa.
        if (action === 'clock-in') payload.verificationPhoto = verificationData.photo || '';
        else delete payload.verificationPhoto;
        payload.verificationLocation  = verificationData.location || '';
        payload.verificationTimestamp = verificationData.timestamp || '';
        // Skor kecocokan wajah & penanda "perlu ditinjau admin" (lihat
        // face-recognition.js confirmAttendance/_verifyFaceIdentity) -
        // dikosongkan kalau memang tidak sempat dicek (mis. toggle Face
        // Recognition di Settings sedang OFF, atau belum ada foto profil).
        payload.faceMatchScore = (verificationData.faceMatchScore !== undefined && verificationData.faceMatchScore !== null)
            ? verificationData.faceMatchScore : '';
        payload.faceMatchFlag  = verificationData.faceMatchFlag || false;

        const result = await this.saveAttendance(payload);

        if (!result || !result.success) {
            // Absen ditolak backend (contoh: di luar radius kantor) -
            // tampilkan alasannya dan JANGAN ubah state lokal sama sekali,
            // supaya tombol absen tetap dalam kondisi semula (belum absen)
            // dan user bisa coba lagi.
            toast.error(result?.error || 'Absen gagal disimpan. Silakan coba lagi.');
            router.navigate('absensi');
            // BUGFIX (2026-09-03): kembalikan penanda gagal secara EKSPLISIT
            // (bukan cuma `return;` polos) - face-recognition.js confirmAttendance()
            // memakai nilai ini untuk MEMUTUSKAN apakah laporan luar-radius/luar-
            // wilayah (kalau ada) boleh dikirim. Sebelum ini ditambahkan, laporan
            // itu SELALU terkirim walau absennya sendiri gagal tersimpan (karena
            // `await` di sana tidak pernah melempar error di jalur gagal ini,
            // cuma `return` biasa) - itulah sebabnya bisa muncul badge "Luar Unit
            // Wilayah" di sesi yang jamnya masih kosong ("–") di Riwayat Absensi:
            // laporannya sempat terkirim duluan sebelum ternyata absennya sendiri
            // gagal tersimpan.
            return { success: false };
        }

        this.attendanceData = { ...payload, ...(result.data || {}) };

        // [TAMBAHAN - Absensi Offline] result.offline ditandai oleh
        // saveAttendance()/_queueOffline() di atas kalau absen ini
        // sebenarnya BELUM sampai ke server, cuma disimpan dulu ke
        // antrean offline (lihat js/offline-queue.js) - tambahkan
        // keterangan ini di toast supaya karyawan tahu absennya akan
        // tersinkron otomatis, bukan mengira sudah pasti tersimpan di
        // server saat itu juga.
        const offlineNote = result.offline
            ? ' (tersimpan offline - akan tersinkron otomatis saat ada sinyal)'
            : '';

        switch (action) {
            case 'clock-in':
                this.currentState = 'clocked-in';
                toast.success(`Absen masuk berhasil: ${timeStr}${offlineNote}`);
                break;
            case 'break':
                this.currentState = 'on-break';
                toast.info(`Absen istirahat: ${timeStr}${offlineNote}`);
                break;
            case 'after-break':
                this.currentState = 'clocked-in';
                toast.success(`Absen kembali bekerja: ${timeStr}${offlineNote}`);
                break;
            case 'clock-out':
                this.currentState = 'completed';
                toast.success(`Absen pulang berhasil: ${timeStr}${offlineNote}`);
                break;
        }

        this.updateUI();
        this.renderTimeline();
        // [TAMBAHAN 2026-09-14] Update cache HP LANGSUNG di sini, tepat
        // setelah absen berhasil tersimpan - sebelumnya cache cuma
        // diperbarui di init() (lihat _saveAttendanceSnapshotToCache() di
        // sana), padahal alur absen ini SELALU dipicu lewat
        // router.navigate('absensi') LEBIH DULU (lihat catatan panjang di
        // atas & di face-recognition.js) - artinya init() sempat jalan &
        // membaca cache LAMA (masih "belum absen") SEBELUM absen ini
        // benar-benar selesai tersimpan di sini. Tanpa baris ini, cache
        // baru akan ke-refresh nanti (kunjungan berikutnya), sehingga
        // sempat kelihatan status lama sesaat begitu halaman Absensi
        // dibuka ulang - persis gejala yang dilaporkan.
        this._saveAttendanceSnapshotToCache();
        // BUGFIX (2026-08-31, lanjutan): naikkan this._renderGen SETELAH
        // menerapkan state yang benar di atas - lihat penjelasan lengkap
        // di init(). Ini memastikan init() manapun yang SEDANG/masih
        // membaca data dari SEBELUM absen ini tersimpan (myRenderGen-nya
        // pasti lebih lama dari nilai baru ini) akan mendeteksi dirinya
        // sudah basi begitu selesai, dan tidak menimpa balik tampilan yang
        // baru saja diterapkan ini dengan data lama.
        this._renderGen++;
        // CATATAN PERFORMA: dulu ada `await this.loadAttendanceHistory()` di
        // sini supaya tabel Riwayat Absensi tidak nampilin data basi. Ini
        // DIHAPUS karena kode yang memanggil processWithVerification() ini
        // (lihat face-recognition.js confirmAttendance()) SELALU langsung
        // router.navigate('absensi') sesudahnya - dan navigate ke halaman
        // 'absensi' otomatis memicu absensi.init() dari awal lagi (lihat
        // window.initAbsensi di bawah), yang SUDAH memanggil
        // loadAttendanceHistory() sendiri. Jadi baris ini cuma bikin 1 kali
        // baca data absensi ke server yang hasilnya langsung dibuang -
        // dihapus supaya jeda antara "Wajah Terverifikasi" dan kembali ke
        // menu Absensi tidak lagi menunggu 1 request tambahan yang sia-sia.
        storage.remove('temp_attendance');
        // BUGFIX (2026-09-03): lihat catatan di titik `return { success: false }`
        // di atas - ini pasangannya untuk jalur SUKSES, dipakai
        // face-recognition.js confirmAttendance() sebagai syarat sebelum
        // mengirim laporan luar-radius/luar-wilayah.
        return { success: true };
    },

    async saveAttendance(payload) {
        const data = payload || this.attendanceData;
        const user = auth.getCurrentUser();
        // Gunakan employeeId jika ada (untuk admin yang punya data karyawan sendiri)
        // Fallback ke id jika employeeId tidak ada
        data.userId = user?.employeeId || user?.id;

        // PENGAMAN TAMBAHAN: kalau userId ternyata KOSONG di sini (mis. sesi
        // sempat dianggap tidak valid & auth.currentUser jadi null di tengah
        // proses verifikasi wajah - lihat perbaikan race condition
        // _patchCachedRow() di Database.gs), JANGAN kirim ke backend sama
        // sekali. Sebelumnya ini terkirim apa adanya dan ditolak backend
        // dengan pesan generik ("userId and date are required") - absen
        // gagal tersimpan TANPA penjelasan jelas ke user kenapa. Sekarang
        // langsung ketahuan jelas & user diarahkan login ulang alih-alih
        // mengira sudah absen padahal tidak tersimpan.
        if (!data.userId) {
            toast.error('Sesi Anda perlu login ulang sebelum bisa absen. Silakan login kembali.');
            if (window.auth) auth.showLogin();
            return { success: false, error: 'Sesi tidak valid (userId kosong)' };
        }

        // Akun demo: JANGAN dikirim ke backend sama sekali - tidak boleh ada
        // baris absensi yang benar-benar tersimpan di Google Sheets. Balikin
        // sukses palsu supaya UI (toast, status, timeline) tetap berjalan
        // normal seperti absen sungguhan, tapi tidak pernah tersimpan -
        // sehingga bisa dicoba absen masuk/istirahat/pulang berulang kali.
        if (this._isDemoAccount()) {
            return { success: true, data: {} };
        }

        // [TAMBAHAN - Absensi Offline] Perangkat memang sedang tidak ada
        // koneksi (mode pesawat/tidak ada sinyal) - jangan buang waktu
        // mencoba fetch() dulu (bakal timeout lama), langsung simpan ke
        // antrean offline. Lihat js/offline-db.js & js/offline-queue.js.
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return this._queueOffline(data);
        }

        const queue = (typeof offlineQueue !== 'undefined') ? offlineQueue : null;

        // [PERBAIKAN 13 Nov 2026] JANGAN kirim aksi yang SAMA dua kali: kalau aksi ini
        // (jenis + jam berdekatan) sudah tersimpan di HP & menunggu/sedang dikirim,
        // anggap SUDAH berhasil - jangan antre/kirim lagi. Inilah pemicu baris absen
        // dobel: koneksi lambat, hasil belum tampil, karyawan menekan Pulang lagi.
        if (queue) {
            try {
                if (await this._findPendingSameAction(data)) {
                    return { success: true, data: { ...data }, offline: true, alreadyQueued: true };
                }
            } catch (e) { /* lanjut seperti biasa */ }
        }

        // [PERBAIKAN Absensi Offline] Kalau masih ada absen yang menunggu
        // sinkron, kirim DULU yang lama (urutan harus tetap: Masuk sebelum
        // Istirahat/Pulang). Kalau setelah dicoba masih ada yang tertinggal,
        // absen baru ini ikut antre di belakangnya - bukan dikirim
        // mendahului, yang bisa membuat Pulang tercatat tanpa Masuk.
        if (queue) {
            try {
                if ((await queue.getPendingCount()) > 0) {
                    await queue.flushQueue({ noJitter: true });
                    if ((await queue.getPendingCount()) > 0) return this._queueOffline(data);
                }
            } catch (e) { /* lanjut kirim langsung seperti biasa */ }
        }

        // [PERBAIKAN 13 Nov 2026] TULIS-DULU (write-ahead): simpan absen ke memori HP
        // (IndexedDB) SEBELUM dikirim. Kalau halaman di-refresh/ditutup/pindah menu di
        // tengah pengiriman yang lambat, absennya TIDAK hilang - tetap di antrean dan
        // disinkron otomatis (dan ditampilkan di halaman Absensi, lihat
        // _overlayPendingOffline). Dulu absen baru masuk antrean SESUDAH pengiriman gagal,
        // jadi kalau halaman keburu di-refresh, absennya hilang & karyawan absen ulang.
        let localId = null;
        if (queue) {
            try { localId = await queue.enqueueAttendance(data, { direct: true, leaseMs: 60000 }); }
            catch (e) { localId = null; }
        }

        try {
            const result = await api.saveAttendance(data);
            // api.request() (js/api.js) MENELAN error jaringan asli & selalu
            // membalas pesan generik persis ini lewat _localFallback() -
            // satu-satunya cara di sini membedakannya dari PENOLAKAN SAH
            // oleh backend (yang selalu membawa pesan error spesifik dari
            // Apps Script sendiri, misal "di luar radius kantor"). Kalau
            // suatu saat _localFallback() diubah, sesuaikan juga pesan ini.
            const networkFail = !result.success && result.error === 'No fallback for action: saveAttendance';
            // Server sibuk/kuota: bukan penolakan sah - biarkan antre & coba lagi nanti
            const busyFail = !result.success && !!queue && queue.RETRYABLE_ERROR && queue.RETRYABLE_ERROR.test(String(result.error || ''));
            if (networkFail || busyFail) {
                if (localId !== null) {
                    await queue.releaseLocal(localId, networkFail ? 'network' : String(result.error));
                    return { success: true, data: { ...data }, offline: true };
                }
                return this._queueOffline(data);
            }
            // Sukses ATAU ditolak backend dengan alasan sah (ditampilkan ke karyawan oleh
            // pemanggil, boleh coba lagi) -> tidak perlu disinkron lagi.
            if (localId !== null) await queue.completeLocal(localId);
            return result;
        } catch (e) {
            console.error('Error saving attendance:', e);
            if (localId !== null) {
                await queue.releaseLocal(localId, String((e && e.message) || e));
                return { success: true, data: { ...data }, offline: true };
            }
            return this._queueOffline(data);
        }
    },

    // [PERBAIKAN 13 Nov 2026] ---- helper antrean offline (jenis aksi, deteksi kiriman ganda, tampilan) ----
    _hhmmNorm(v) {
        const t = String(v == null ? '' : v).trim().replace('.', ':');
        const m = /^(\d{1,2}):(\d{2})/.exec(t);
        return m ? (('0' + m[1]).slice(-2) + ':' + m[2]) : t;
    },
    _minutesOf(v) {
        const m = /^(\d{2}):(\d{2})$/.exec(this._hhmmNorm(v));
        return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
    },
    // Jenis aksi sebuah payload: kolom TERBARU yang terisi menentukan (payload Pulang
    // juga membawa jam Masuk/Istirahat sebelumnya).
    _actionOf(rec) {
        if (rec.clockOut) return 'clock-out';
        if (rec.breakEnd) return 'after-break';
        if (rec.breakStart) return 'break';
        return 'clock-in';
    },
    _actionTime(rec) { return rec.clockOut || rec.breakEnd || rec.breakStart || rec.clockIn || ''; },

    // Aksi yang sama (hari + jenis, jamnya berselisih <= 30 menit) yang masih di antrean/dikirim.
    async _findPendingSameAction(data) {
        if (typeof offlineQueue === 'undefined') return null;
        const recs = await offlineQueue.getPendingRecords();
        const key = this._actionOf(data);
        const t = this._minutesOf(this._actionTime(data));
        return recs.find((r) => {
            if (String(r.userId) !== String(data.userId) || String(r.date) !== String(data.date)) return false;
            if (this._actionOf(r) !== key) return false;
            const rt = this._minutesOf(this._actionTime(r));
            return (t === null || rt === null) ? true : Math.abs(t - rt) <= 30;
        }) || null;
    },

    // Absen yang masih menunggu sinkron DITAMPILKAN di halaman Absensi (tombol/status/timeline
    // ikut maju), supaya setelah pindah menu / refresh karyawan tidak mengira absennya hilang
    // dan tidak absen ulang. Server belum punya datanya, jadi digabungkan dari antrean HP.
    async _overlayPendingOffline() {
        try {
            if (typeof offlineQueue === 'undefined') return;
            const user = auth.getCurrentUser();
            if (!user) return;
            const uid = String(user.employeeId || user.id);
            const recs = (await offlineQueue.getPendingRecords())
                .filter((r) => String(r.userId) === uid)
                .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
            if (!recs.length) return;
            if (['excused', 'excused-pending', 'dinas'].indexOf(this.currentState) !== -1) return;

            const first = recs[0];
            const today = this.attendanceData || {
                id: null, userId: uid, date: first.date, shift: first.shift || '',
                clockIn: '', clockOut: '', breakStart: '', breakEnd: '', status: 'waiting'
            };
            let applied = false;
            recs.forEach((r) => {
                if (r.date && today.date && String(r.date) !== String(today.date)) return;
                const isIn = this._actionOf(r) === 'clock-in';
                const tin = this._hhmmNorm(today.clockIn);
                const rin = this._hhmmNorm(r.clockIn);
                if (isIn) {
                    if (!tin && r.clockIn) { today.clockIn = r.clockIn; applied = true; }
                } else {
                    // aksi lanjutan hanya berlaku untuk baris yang jam Masuknya sama (beda sesi = beda baris)
                    if (rin && tin && rin !== tin) return;
                    if (!tin && rin) { today.clockIn = r.clockIn; applied = true; }
                    ['breakStart', 'breakEnd', 'clockOut'].forEach((f) => {
                        if (r[f] && !today[f]) { today[f] = r[f]; applied = true; }
                    });
                }
            });
            if (!applied) return;
            this.attendanceData = today;
            if (today.clockOut) this.currentState = 'completed';
            else if (today.breakStart && !today.breakEnd) this.currentState = 'on-break';
            else if (today.clockIn) this.currentState = 'clocked-in';
        } catch (e) { /* abaikan - tampilan tetap dari server */ }
    },

    // [TAMBAHAN - Absensi Offline] Simpan payload absen ke antrean
    // IndexedDB (lewat offline-queue.js) supaya tidak pernah gagal
    // tersimpan hanya karena tidak ada sinyal - lalu balas ke pemanggil
    // SEOLAH sukses (success:true, dengan flag `offline:true`) supaya
    // processWithVerification() tetap jalan seperti alur absen berhasil
    // biasa (status berubah, timeline ke-update, dst), cuma toast-nya beda
    // (lihat pemakaian flag `offline` di processWithVerification()).
    //
    // CATATAN JUJUR (perlu diketahui): validasi "di luar radius kantor"
    // dilakukan backend saat request BENAR-BENAR diterima server. Selama
    // masih di antrean offline, absen ini BELUM tervalidasi radius-nya -
    // kalau nanti pas disinkronkan ternyata ditolak backend, record-nya
    // ditandai 'failed' di IndexedDB (TIDAK dihapus, TIDAK diulang
    // otomatis lagi) supaya bisa ditinjau manual, meski karyawan sudah
    // sempat melihat status "berhasil" di HP-nya duluan.
    async _queueOffline(data) {
        if (typeof offlineQueue === 'undefined') {
            // js/offline-queue.js entah kenapa belum termuat - JANGAN
            // pura-pura sukses, supaya tidak ada absen yang hilang tanpa
            // jejak sama sekali.
            return { success: false, error: 'Tidak ada koneksi & modul absen offline tidak tersedia. Coba lagi setelah memuat ulang halaman.' };
        }
        await offlineQueue.enqueueAttendance(data);
        return { success: true, data: { ...data }, offline: true };
    },

    updateUI() {
        const statusRing    = document.querySelector('.status-ring');
        const statusText    = document.querySelector('.status-text');
        const statusSubtext = document.querySelector('.status-subtext');

        // Sesi Masuk hari ini (dipakai buat teks status di bawah, dan buat
        // nonaktifkan tombol Masuk lebih ke bawah) - dihitung di awal supaya
        // bisa dipakai state 'waiting' juga.
        const sesiMasukUntukStatus = this._getSessions().find(s => s.field === 'clockIn');
        const portalMasukBelumBuka = !!sesiMasukUntukStatus && !this._isSessionOpen(sesiMasukUntukStatus.opensAt);

        if (statusRing) {
            statusRing.className = 'status-ring';
            const states = {
                libur:      { cls: 'waiting',   text: this._isTidakTerjadwal() ? 'Tidak Terjadwal' : 'Hari Libur',       sub: (this.accessInfo && this.accessInfo.message) || 'Tidak ada jadwal kerja hari ini' },
                waiting:    portalMasukBelumBuka
                    ? { cls: 'waiting', text: 'Menunggu Jam Masuk', sub: `Absen baru bisa dimulai pukul ${sesiMasukUntukStatus.opensAt}` }
                    : { cls: 'waiting', text: 'Siap Absen Masuk', sub: 'Tekan tombol di bawah untuk absen' },
                'clocked-in': { cls: 'active',  text: 'Sedang Bekerja',   sub: 'Semangat bekerja!' },
                'on-break': { cls: 'on-break',  text: 'Sedang Istirahat', sub: 'Nikmati waktu istirahat Anda' },
                completed:  { cls: 'completed', text: 'Selesai Bekerja',  sub: 'Terima kasih atas kerja kerasnya!' },
                dinas:      { cls: 'completed', text: 'Sedang Dinas Luar (SPPD)', sub: 'Semua sesi absensi hari ini otomatis Hadir' },
                excused:    { cls: 'completed', text: this._activeExcusedRecord?.typeLabel || this.attendanceData.clockIn || 'Izin/Cuti', sub: 'Absensi hari ini mengikuti pengajuan yang sudah disetujui' },
                // Izin/Sakit yang SUDAH DIAJUKAN tapi BELUM final disetujui
                // (lihat _checkPendingIzinToday) - merah, beda dari 'excused'
                // (hijau/abu) di atas yang khusus untuk yang sudah disetujui
                // penuh.
                'excused-pending': { cls: 'pending-review', text: this._activeExcusedRecord?.typeLabel || 'Izin', sub: 'Sudah diajukan, menunggu persetujuan atasan' },
                // PERBAIKAN (2026-09-14): dulu kondisi ini ikut tertampung di
                // 'libur' (lihat catatan di loadAccessInfo()/loadTodayAttendance()) -
                // sekarang state sendiri supaya tidak terbaca seolah hari ini
                // memang tidak ada jadwal kerja.
                'access-error': { cls: 'waiting', text: 'Gagal Memuat Jadwal', sub: 'Server sedang sibuk - muat ulang halaman untuk coba lagi' },
            };
            const s = states[this.currentState] || states.waiting;
            statusRing.classList.add(s.cls);
            if (statusText)    statusText.textContent    = s.text;
            if (statusSubtext) statusSubtext.textContent = s.sub;
        }

        // Cuma tampilkan 1 baris - utk sesi BERIKUTNYA yang belum diabsen
        // (mis. sudah Masuk & sudah Istirahat Keluar -> yang ditampilkan
        // "Istirahat Masuk baru bisa dimulai pukul ..."), BUKAN semua sesi
        // sekaligus. Sengaja TIDAK ditampilkan sama sekali di state
        // 'waiting' (belum absen Masuk) - jam bukanya Masuk sudah ada di
        // status-subtext ("Absen baru bisa dimulai pukul ...") begitu
        // portalnya belum buka, jadi kalau ditambah lagi di sini jadi
        // dobel/percuma. Berlaku otomatis utk SEMUA jenis jadwal (Reguler
        // maupun shift multi-sesi Operator spt BNA Amuntai/SATPAM) karena
        // sama-sama lewat _getSessions(); label barisnya pakai label sesi
        // PERSIS seperti yang diatur Admin di menu Jadwal Shift.
        // [DIUBAH 2026-10-30] Info sesi berikutnya dipindah dari kartu status ke badge kartu Shift
        // di atas (lebih terlihat) + hitung mundur - lihat _renderNextSessionChip(). Elemen lama
        // status-sessions-info dibiarkan tersembunyi (tidak dihapus supaya referensi lain aman).
        const sessionsInfoEl = document.getElementById('status-sessions-info');
        if (sessionsInfoEl) {
            sessionsInfoEl.innerHTML = '';
            sessionsInfoEl.style.display = 'none';
        }
        const showSessionsInfo = ['clocked-in', 'on-break'].includes(this.currentState);
        this._nextSessionInfo = showSessionsInfo
            ? (this._getSessions().find(sesi => sesi.opensAt && !this.attendanceData[sesi.field]) || null)
            : null;
        this._renderNextSessionChip(true);

        // Banner info Dinas Luar (SPPD)
        const dinasInfo = document.getElementById('dinas-luar-info');
        if (dinasInfo) {
            if (this.attendanceData.isDinasLuar) {
                dinasInfo.style.display = 'block';
                const tujuanEl = document.getElementById('dinas-luar-tujuan');
                const tanggalEl = document.getElementById('dinas-luar-tanggal');
                if (tujuanEl) tujuanEl.textContent = this.attendanceData.suratTugasTujuan || '-';
                if (tanggalEl) tanggalEl.textContent = this._activeSuratTugas?.tanggalSelesai || '-';
            } else {
                dinasInfo.style.display = 'none';
            }
        }

        // Banner info Izin/Cuti (mirip pola banner Dinas Luar di atas) -
        // sekarang tampil untuk 2 kondisi: 'excused-pending' (merah, masih
        // menunggu) dan 'excused' (hijau, sudah final disetujui).
        const excusedInfo = document.getElementById('excused-info');
        if (excusedInfo) {
            const isPendingBanner  = this.currentState === 'excused-pending';
            const isApprovedBanner = this.currentState === 'excused';
            if (isPendingBanner || isApprovedBanner) {
                excusedInfo.style.display = 'block';
                const typeLabelEl  = document.getElementById('excused-type-label');
                const tanggalEl    = document.getElementById('excused-tanggal');
                const mainNoteEl   = document.getElementById('excused-main-note');
                const reviewEl     = document.getElementById('excused-review-status');
                const defaultLabel = this._activeExcusedRecord?.type === 'cuti' ? 'Cuti' : 'Izin';
                if (typeLabelEl) typeLabelEl.textContent = this._activeExcusedRecord?.typeLabel || defaultLabel;
                if (tanggalEl)   tanggalEl.textContent   = this._activeExcusedRecord?.tanggalSelesai || '-';

                // Merah selagi menunggu persetujuan, hijau begitu sudah
                // disetujui penuh - sama pola warnanya dengan status-ring
                // (lihat states.excused / states['excused-pending'] di atas
                // dan .status-ring.pending-review di absensi.css).
                if (isPendingBanner) {
                    excusedInfo.style.background   = '#FEF2F2';
                    excusedInfo.style.borderColor  = '#FECACA';
                    excusedInfo.style.color        = '#B91C1C';
                    if (mainNoteEl) mainNoteEl.textContent = 'Pengajuan sudah masuk, silakan tetap tunggu keputusan atasan.';
                    if (reviewEl)   reviewEl.textContent   = 'Menunggu ditinjau';
                } else {
                    excusedInfo.style.background   = '#ECFDF5';
                    excusedInfo.style.borderColor  = '#A7F3D0';
                    excusedInfo.style.color        = '#065F46';
                    if (mainNoteEl) mainNoteEl.textContent = 'Tidak perlu/tidak bisa absen manual untuk rentang tanggal ini.';
                    if (reviewEl)   reviewEl.textContent   = 'Sudah ditinjau';
                }
            } else {
                excusedInfo.style.display = 'none';
            }
        }

        // Badge "tanggal merah" / "libur" (Sabtu-Minggu dsb) - reuse
        // this.currentState === 'libur' yang sudah dihitung di
        // loadTodayAttendance() dari accessInfo.canAccess === false (lihat
        // checkAttendanceAccess() di Attendance.gs). Dibedakan 2 tampilan:
        // - accessInfo.holiday terisi -> tanggal merah nasional (Idul
        //   Fitri, Maulid Nabi, HUT RI, dst - warna merah, lebih tegas).
        // - selain itu -> libur mingguan biasa (Sabtu/Minggu utk jadwal
        //   Reguler/Jaga Malam/TRD - dayGroup.libur di getShiftTypesConfig())
        //   warna netral/kuning, reuse skema warna excused-info di atas.
        const holidayBadge = document.getElementById('holiday-badge-info');
        if (holidayBadge) {
            if (this.currentState === 'libur' && this.accessInfo) {
                holidayBadge.style.display = 'block';
                const titleEl = document.getElementById('holiday-badge-title');
                const nameEl  = document.getElementById('holiday-badge-name');
                if (this.accessInfo.holiday) {
                    holidayBadge.style.background = '#FEF2F2';
                    holidayBadge.style.borderColor = '#FECACA';
                    holidayBadge.style.color = '#B91C1C';
                    if (titleEl) titleEl.textContent = 'Hari ini tanggal merah:';
                    if (nameEl)  nameEl.textContent  = this.accessInfo.holiday;
                } else {
                    holidayBadge.style.background = '#FFFBEB';
                    holidayBadge.style.borderColor = '#FDE68A';
                    holidayBadge.style.color = '#92400E';
                    if (titleEl) titleEl.textContent = this._isTidakTerjadwal() ? 'Anda tidak terjadwal hari ini' : 'Hari ini libur:';
                    // Ambil nama hari dari pesan backend, mis. "Hari ini libur
                    // (Sabtu)" -> "Sabtu" - lihat dayGroup.label di
                    // getShiftTypesConfig() (Setting.gs).
                    const match = /\(([^)]+)\)/.exec(this.accessInfo.message || '');
                    if (nameEl) nameEl.textContent = (this._isTidakTerjadwal() || !match) ? '' : match[1];
                }
            } else {
                holidayBadge.style.display = 'none';
            }
        }

        // Tombol "Sanggahan Absensi": saat hari ini LIBUR (tanggal merah /
        // libur jadwal / tidak terjadwal jaga) tombol dinonaktifkan + badge
        // kecil di tombolnya. Di luar libur dikembalikan normal.
        const sanggahanBtn = document.getElementById('btn-sanggahan-absensi-trigger');
        if (sanggahanBtn) {
            const liburSekarang = this.currentState === 'libur';
            sanggahanBtn.disabled = liburSekarang;
            sanggahanBtn.style.opacity = liburSekarang ? '0.6' : '';
            sanggahanBtn.style.cursor = liburSekarang ? 'not-allowed' : '';
            let liburBadge = document.getElementById('sanggahan-libur-badge');
            if (liburSekarang) {
                if (!liburBadge) {
                    liburBadge = document.createElement('span');
                    liburBadge.id = 'sanggahan-libur-badge';
                    liburBadge.style.cssText = 'display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;background:#FEF2F2;border:1px solid #FECACA;color:#B91C1C;font-size:0.65rem;font-weight:700;vertical-align:middle;white-space:nowrap;';
                    const strongEl = sanggahanBtn.querySelector('strong');
                    if (strongEl) strongEl.appendChild(liburBadge);
                }
                liburBadge.textContent = this._isTidakTerjadwal() ? 'Tidak terjadwal - tidak bisa mengajukan' : 'Libur - tidak bisa mengajukan';
            } else if (liburBadge) {
                liburBadge.remove();
            }
        }

        // PERBAIKAN (2026-09-14): tombol absen tetap dikunci untuk state baru
        // 'access-error' juga (sama seperti 'libur' sebelumnya) - PERILAKU
        // AMAN ini SENGAJA TIDAK diubah, karena selama jadwal hari ini belum
        // berhasil dimuat dari backend, aplikasi memang belum tahu jam/sesi
        // absen yang berlaku. Yang berubah cuma PESAN yang dilihat karyawan
        // (lihat states map di atas & updateShiftInfoCard()), bukan
        // perilaku tombolnya.
        const isLibur     = this.currentState === 'libur' || this.currentState === 'access-error';
        const isExcused   = this.currentState === 'excused';
        // Hari Izin/Cuti (excused) selalu tampilkan semua sesi (Clock In,
        // Istirahat, Selesai Istirahat, Clock Out) meski _hasBreak() false
        // (mis. accessInfo gagal dimuat) - backend selalu mengisi keempat
        // field itu dengan label Izin/Cuti untuk hari yang di-excuse
        // (lihat _markAttendanceRangeAsExcused di Attendance.gs).
        const hasBreak    = this._hasBreak() || isExcused;
        const d           = this.attendanceData;

        // Tombol Masuk - selain "sudah absen atau belum", ikut cek jendela
        // sesi (_isSessionOpen) supaya tombol tidak tampil aktif/hijau kalau
        // memang belum/sudah lewat jam yang diizinkan (lihat handleClockIn()
        // yang mengecek hal sama saat diklik - di sini disamakan supaya
        // tampilan tombolnya konsisten, bukan cuma ketahuan ditolak setelah
        // diklik).
        const sesiMasuk = this._getSessions().find(s => s.field === 'clockIn');
        const masukBelumBuka = !!sesiMasuk && !this._isSessionOpen(sesiMasuk.opensAt);

        const btnIn = document.getElementById('btn-clock-in');
        if (btnIn) {
            // Judul tombol ikut nama sesi yang diatur Admin di Jadwal Shift
            // (mis. "Masuk"), bukan teks tetap - supaya konsisten dengan
            // nama yang admin pilih sendiri di halaman Jadwal Shift.
            const inLabelEl = btnIn.querySelector('.btn-label');
            if (inLabelEl && sesiMasuk && sesiMasuk.label) inLabelEl.textContent = sesiMasuk.label;
            btnIn.disabled = !!d.clockIn || isLibur || masukBelumBuka;
            const el = document.getElementById('clock-in-time');
            if (d.clockIn) {
                btnIn.classList.add('completed');
                if (el) { el.textContent = d.clockIn; el.style.color = (d.clockIn === 'Menunggu Approval') ? '#D97706' : ''; }
            } else {
                btnIn.classList.remove('completed');
                // PENTING: reset ke placeholder - kalau tidak, teks jam dari
                // sesi/user SEBELUMNYA (mis. user lain yang tadi absen di
                // perangkat/tab yang sama) akan tetap kelihatan seolah punya
                // user yang sedang login sekarang, padahal attendanceData-nya
                // sendiri sudah benar kosong.
                if (el) { el.textContent = '--:--'; el.style.color = ''; }
            }
        }

        // Tombol Istirahat — sembunyikan jika shift tidak punya istirahat (misal Jumat)
        const btnBreak = document.getElementById('btn-break');
        const btnAfterBreak = document.getElementById('btn-after-break');
        const breakSection = document.getElementById('break-section'); // tambahkan id ini di HTML jika belum ada

        if (!hasBreak) {
            if (breakSection) breakSection.style.display = 'none';
            if (btnBreak) btnBreak.style.display = 'none';
            if (btnAfterBreak) btnAfterBreak.style.display = 'none';
        } else {
            const sesiIstirahat = this._getSessions().find(s => s.field === 'breakStart');
            const istirahatBelumBuka = !!sesiIstirahat && !this._isSessionOpen(sesiIstirahat.opensAt);
            const sesiSetelahIstirahat = this._getSessions().find(s => s.field === 'breakEnd');
            const setelahIstirahatBelumBuka = !!sesiSetelahIstirahat && !this._isSessionOpen(sesiSetelahIstirahat.opensAt);

            if (breakSection) breakSection.style.display = '';
            if (btnBreak) {
                // Judul tombol ikut nama sesi breakStart yang diatur Admin
                // di Jadwal Shift (mis. "Absen Malam"), bukan teks tetap
                // "Istirahat" - lihat catatan yang sama di btnIn di atas.
                const breakLabelEl = btnBreak.querySelector('.btn-label');
                if (breakLabelEl && sesiIstirahat && sesiIstirahat.label) breakLabelEl.textContent = sesiIstirahat.label;
                btnBreak.style.display = '';
                btnBreak.disabled = !d.clockIn || !!d.breakStart || !!d.clockOut || istirahatBelumBuka || this._isSessionExpired('breakStart');
                const el = document.getElementById('break-time');
                if (d.breakStart) {
                    btnBreak.classList.add('completed');
                    if (el) { el.textContent = d.breakStart; el.style.color = (d.breakStart === 'Menunggu Approval') ? '#D97706' : ''; }
                } else {
                    btnBreak.classList.remove('completed');
                    if (el) { el.textContent = (d.clockIn && this._isSessionExpired('breakStart')) ? 'Tidak Hadir' : '--:--'; el.style.color = ''; }
                }
            }
            if (btnAfterBreak) {
                // PERBAIKAN (3 September 2026): sebelumnya tombol/timeline
                // "Selesai Istirahat" SELALU ditampilkan begitu shift punya
                // sesi breakStart ("Istirahat"), tanpa cek apakah shift itu
                // memang mendefinisikan sesi breakEnd-nya sendiri secara
                // terpisah di Jadwal Shift. Kalau Admin cuma menambahkan
                // sesi "Istirahat" (breakStart) tanpa sesi "Selesai
                // Istirahat" (breakEnd) - mis. shift Operator 24 Jam di
                // laporan ini - "Selesai Istirahat" ikut muncul padahal
                // seharusnya tidak ada. Sekarang dicek eksplisit: sesi
                // breakEnd HARUS ada sendiri di konfigurasi shift baru
                // tombol/timeline ini ditampilkan.
                const hasAfterBreak = this._getSessions().some(s => s.field === 'breakEnd') || isExcused;
                btnAfterBreak.style.display = hasAfterBreak ? '' : 'none';
                if (hasAfterBreak) {
                    // Judul tombol ikut nama sesi breakEnd yang diatur Admin
                    // di Jadwal Shift (mis. "Absen malam 2"), bukan teks
                    // tetap "Selesai Istirahat".
                    const afterBreakLabelEl = btnAfterBreak.querySelector('.btn-label');
                    if (afterBreakLabelEl && sesiSetelahIstirahat && sesiSetelahIstirahat.label) afterBreakLabelEl.textContent = sesiSetelahIstirahat.label;
                    // [PERBAIKAN] Dulu tombol ini mati selama Istirahat (breakStart) kosong, jadi karyawan
                    // yang melewati Istirahat tidak pernah bisa menekan Selesai Istirahat dan backend
                    // tidak sempat menandai sesi yang dilewati sebagai 'Tidak Hadir'. Sekarang cukup
                    // jendela waktu sesi breakEnd yang sudah buka (setelahIstirahatBelumBuka).
                    btnAfterBreak.disabled = !d.clockIn || (!d.breakStart && !sesiSetelahIstirahat) || !!d.breakEnd || !!d.clockOut || setelahIstirahatBelumBuka || this._isSessionExpired('breakEnd') || this._isAfterBreakLocked();
                    const elAfter = document.getElementById('after-break-time');
                    if (d.breakEnd) {
                        btnAfterBreak.classList.add('completed');
                        if (elAfter) { elAfter.textContent = d.breakEnd; elAfter.style.color = (d.breakEnd === 'Menunggu Approval') ? '#D97706' : ''; }
                    } else {
                        btnAfterBreak.classList.remove('completed');
                        if (elAfter) { elAfter.textContent = (d.clockIn && this._isSessionExpired('breakEnd')) ? 'Tidak Hadir' : '--:--'; elAfter.style.color = ''; }
                    }
                }
            }
        }

        // Tombol Pulang - ikut cek jendela sesi juga, sama seperti Masuk di atas.
        const sesiPulang = this._getSessions().find(s => s.field === 'clockOut');
        const pulangBelumBuka = (!!sesiPulang && !this._isSessionOpen(sesiPulang.opensAt)) || this._pulangTerkunciWaktu();

        const btnOut = document.getElementById('btn-clock-out');
        if (btnOut) {
            // Judul tombol ikut nama sesi clockOut yang diatur Admin di
            // Jadwal Shift (mis. "Pulang"), bukan teks tetap.
            const outLabelEl = btnOut.querySelector('.btn-label');
            if (outLabelEl && sesiPulang && sesiPulang.label) outLabelEl.textContent = sesiPulang.label;
            btnOut.disabled = !d.clockIn || !!d.clockOut || pulangBelumBuka || !!this._getPulangBlockingSession();
            const el = document.getElementById('clock-out-time');
            if (d.clockOut) {
                btnOut.classList.add('completed');
                if (el) { el.textContent = d.clockOut; el.style.color = (d.clockOut === 'Menunggu Approval') ? '#D97706' : ''; }
            } else {
                btnOut.classList.remove('completed');
                if (el) { el.textContent = '--:--'; el.style.color = ''; }
            }
        }

        // Tombol Input Surat Tugas (SPPD) - dikunci selama user masih dalam
        // rentang Izin/Cuti yang sedang berjalan (currentState 'excused'),
        // supaya tidak bisa input dinas luar yang tumpang tindih dengan
        // Izin/Cuti yang sudah disetujui. Otomatis aktif lagi begitu
        // currentState bukan 'excused' lagi (rentang izin/cuti sudah lewat).
        const btnSuratTugas = document.getElementById('btn-surat-tugas-trigger');
        if (btnSuratTugas) {
            btnSuratTugas.disabled = isExcused;
            btnSuratTugas.classList.toggle('disabled', isExcused);
            const subEl = document.getElementById('surat-tugas-trigger-sub');
            if (subEl) {
                subEl.textContent = isExcused
                    ? 'Tidak bisa diisi selama masih Izin/Cuti'
                    : 'Sedang dinas luar? Catat di sini';
            }
        }
        // Kunci juga kalau masih ada SPPD yang menunggu approval admin
        // (lihat suratTugas.applyLockUI() di surat-tugas.js).
        if (window.suratTugas) suratTugas.applyLockUI();
    },

    renderTimeline() {
        const timeline = document.getElementById('attendance-timeline');
        if (!timeline) return;

        // Peta type timeline -> field sesi, dipakai supaya judul tiap item
        // timeline ikut nama sesi yang diatur Admin di Jadwal Shift (mis.
        // "Absen Malam"), bukan teks tetap "Istirahat"/"Selesai Istirahat" -
        // sama seperti label tombol di updateUI().
        const timelineFieldByType = {
            'clock-in':    'clockIn',
            'break':       'breakStart',
            'after-break': 'breakEnd',
            'clock-out':   'clockOut',
        };

        timeline.querySelectorAll('.timeline-item').forEach(item => {
            const type   = item.dataset.type;
            const timeEl = item.querySelector('.timeline-time');
            item.className = 'timeline-item pending';
            const d = this.attendanceData;

            const titleEl = item.querySelector('.timeline-title');
            if (titleEl) {
                const sesiForType = this._getSessions().find(s => s.field === timelineFieldByType[type]);
                if (sesiForType && sesiForType.label) titleEl.textContent = sesiForType.label;
            }

            const map = {
                'clock-in':    d.clockIn,
                'break':       d.breakStart,
                'after-break': d.breakEnd,
                'clock-out':   d.clockOut,
            };

            if (map[type]) {
                item.classList.add('completed');
                if (timeEl) { timeEl.textContent = map[type]; timeEl.style.color = (map[type] === 'Menunggu Approval') ? '#D97706' : ''; }
            } else {
                // PENTING: reset ke placeholder, sama seperti di updateUI() -
                // supaya jam dari sesi/user sebelumnya tidak "nyangkut" tampil
                // di timeline user yang sedang login sekarang.
                if (timeEl) { timeEl.textContent = '--:--'; timeEl.style.color = ''; }
            }

            // Sembunyikan item istirahat jika shift tidak punya istirahat -
            // KECUALI hari ini status excused (Izin/Cuti), tetap tampilkan
            // semua item supaya konsisten dengan card di atas.
            // PERBAIKAN (3 September 2026): "Selesai Istirahat" (after-break)
            // dicek TERPISAH dari "Istirahat" (break) - shift bisa saja cuma
            // definisikan sesi breakStart tanpa breakEnd sendiri (lihat
            // catatan yang sama di updateUI()), jadi item timeline-nya juga
            // harus ikut disembunyikan kalau begitu, bukan ikut nyangkut
            // tampil cuma karena sesi breakStart-nya ada.
            const isExcusedTimeline = this.currentState === 'excused';
            const hideThisItem = type === 'break'
                ? (!this._hasBreak() && !isExcusedTimeline)
                : type === 'after-break'
                    ? (!this._getSessions().some(s => s.field === 'breakEnd') && !isExcusedTimeline)
                    : false;
            if (hideThisItem) {
                item.style.display = 'none';
            } else {
                item.style.display = '';
            }
        });
    }
};

window.initAbsensi = () => { absensi.init(); };
window.absensi = absensi;

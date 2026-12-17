/**
 * Portal Karyawan - Authentication
 * Handle login/logout and session management
 */

const auth = {
    currentUser: null,

    // Sesi login otomatis dianggap habis setelah durasi ini (ms), supaya
    // perangkat yang pernah dipakai login (mis. HP) tidak selamanya langsung
    // masuk dashboard tanpa login ulang. 12 jam.
    SESSION_DURATION_MS: 12 * 60 * 60 * 1000,

    // Kalau app/browser ditutup (atau di-background, mis. minimize/kunci
    // layar/pindah app lain) dan BARU dibuka lagi setelah lebih dari durasi
    // ini, sesi dianggap habis walau SESSION_DURATION_MS di atas belum
    // lewat - beda dari expiry 12 jam yang dihitung dari waktu login,  ini
    // dihitung dari kapan TERAKHIR app-nya aktif/kelihatan. 30 menit.
    IDLE_LOGOUT_MS: 30 * 60 * 1000,

    // Fitur "1 perangkat saja": tiap sekian detik, cek ke server apakah
    // sessionToken perangkat ini masih yang paling baru untuk akun ini.
    // Kalau akun ini ternyata sudah login lagi di perangkat lain, sesi di
    // perangkat ini otomatis di-logout dengan notifikasi.
    //
    // PERBAIKAN PERFORMA (17 September 2026): SEBELUMNYA 5 detik - di jam
    // sibuk (banyak karyawan absen bersamaan: pagi/istirahat/pulang),
    // polling ini jalan TERUS-MENERUS oleh SETIAP karyawan yang sedang
    // membuka aplikasi, terlepas dari apakah mereka sedang absen atau
    // tidak, dan ikut berebut slot eksekusi server dengan request absen
    // yang sungguhan penting. Diperlambat jadi 10 detik (separuh beban
    // dibanding sebelumnya) - deteksi "akun dipakai di HP lain" tetap
    // terjadi dalam hitungan detik, bedanya tidak terasa oleh karyawan,
    // tapi beban ke server berkurang signifikan. Digabung dengan
    // startSessionWatcher()/stopSessionWatcher() di bawah yang sekarang
    // MENGHENTIKAN polling ini sepenuhnya selagi halaman sedang tidak
    // dilihat (mis. app di-minimize/pindah ke app lain/layar dikunci),
    // bebannya berkurang lebih jauh lagi karena karyawan yang HP-nya
    // sedang tidak dipegang tidak lagi ikut memoling sama sekali.
    // PERBAIKAN BEBAN SERVER (24 September 2026): 10 detik -> 60 detik.
    // Tiap cek = 1 eksekusi Apps Script (jatah 30 slot bersamaan per akun
    // Google). 150 karyawan x 1 cek/10 detik = ~15 eksekusi/detik yang
    // terus menempati slot walau tidak ada yang absen - ini yang membuat
    // Login/Absensi ikut antre. Dengan 60 detik beban polling turun 6x.
    SESSION_CHECK_INTERVAL_MS: 60 * 1000,
    _sessionWatcherId: null,
    _visibilityHandler: null,

    init() {
    // [PERBAIKAN PWA] Pasang handler form login PALING AWAL, sebelum pemulihan
    // sesi di bawah. Sebelumnya, kalau pemulihan sesi/tampilan melempar error
    // (mis. file JS campuran versi lama-baru dari cache PWA), handler ini tidak
    // pernah terpasang sehingga klik "Login" memicu submit bawaan browser =
    // halaman cuma ter-refresh tanpa pesan apa pun.
    const loginFormEarly = document.getElementById('login-form');
    if (loginFormEarly) {
        loginFormEarly.addEventListener('submit', (e) => this.handleLogin(e));
    }
    try {
    const session = storage.get('session');
    if (session && session.id && session.role && !this.isSessionExpired(session)) {
        if (this._isIdleTimedOut()) {
            // App sempat ditutup/di-background >30 menit - anggap sesi
            // habis walau belum 12 jam, harus login ulang.
            storage.remove('session');
            storage.remove('lastHiddenAt');
            this.showLogin();
            toast.show(
                'Sesi Anda berakhir karena aplikasi tidak aktif lebih dari 30 menit. Silakan login kembali.',
                'warning', 'Sesi Berakhir', 6000
            );
        } else {
            this.currentUser = session;
            this.showApp(true); // true = restore sesi (refresh halaman), BUKAN login baru
            this.startSessionWatcher();
        }
    } else {
        storage.remove('session');
        this.showLogin();
    }
    this._startIdleTracking();
    } catch (err) {
        // Sesi tersimpan/tampilan gagal dipulihkan -> buang sesi lama & tampilkan
        // layar login dengan pesan yang jelas, bukan diam-diam.
        console.error('Gagal memulihkan sesi/tampilan awal:', err);
        try { storage.remove('session'); } catch (e2) { /* abaikan */ }
        try { this.showLogin(); } catch (e3) { /* abaikan */ }
        try { toast.error('Terjadi kendala memuat aplikasi (' + (err && err.message ? err.message : 'error') + '). Silakan login ulang; kalau berulang, tekan tombol Perbarui Aplikasi.'); } catch (e4) { /* abaikan */ }
    }

        // Toggle password visibility
        const togglePassword = document.getElementById('toggle-password');
        if (togglePassword) {
            togglePassword.addEventListener('click', () => this.togglePasswordVisibility());
        }

        // Logout button
        const logoutBtn = document.getElementById('btn-logout');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', () => this.handleLogout());
        }


        // Profile click - open profile modal
        // (helper isSessionExpired ada di bawah, dipakai oleh init() di atas)
        const userProfile = document.querySelector('.user-profile');
        if (userProfile) {
            // Make the user info area clickable (not the logout button)
            const userInfoArea = userProfile.querySelector('.user-info');
            const userAvatarArea = userProfile.querySelector('.user-avatar');
            if (userInfoArea) {
                userInfoArea.style.cursor = 'pointer';
                userInfoArea.addEventListener('click', () => this.openProfileModal());
            }
            if (userAvatarArea) {
                userAvatarArea.style.cursor = 'pointer';
                userAvatarArea.addEventListener('click', () => this.openProfileModal());
            }
        }
        this._setupBiometricLogin(); // NEW
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') this.refreshSharedMenus();
        });
        this._startLoginClock(); // [TAMBAHAN] widget jam & tanggal live di halaman Login
    },

    // [TAMBAHAN] Widget jam & tanggal live di halaman Login - murni
    // pemanis tampilan, tidak berhubungan dengan jam absen sungguhan (jam
    // absen tetap diambil dari SERVER, bukan dari jam perangkat ini - lihat
    // getServerTime() di api.js). Aman dipanggil di halaman mana pun; kalau
    // elemennya tidak ada (mis. dipanggil ulang setelah showApp()), cukup
    // berhenti diam-diam tanpa error.
    _startLoginClock() {
        const timeEl = document.getElementById('login-live-clock-time');
        const dateEl = document.getElementById('login-live-clock-date');
        if (!timeEl || !dateEl) return;

        const HARI = ['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
        const BULAN = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

        const tick = () => {
            // Selalu WITA, apa pun zona waktu HP (lihat dateTime.getWitaParts di main.js)
            const w = dateTime.getWitaParts(dateTime.now());
            const hh = String(w.hour).padStart(2, '0');
            const mm = String(w.minute).padStart(2, '0');
            const ss = String(w.second).padStart(2, '0');
            timeEl.textContent = `${hh}:${mm}:${ss} ${dateTime.TZ_LABEL}`;
            dateEl.textContent = `${HARI[w.weekday]}, ${w.day} ${BULAN[w.month - 1]} ${w.year}`;
        };
        tick();
        if (this._loginClockIntervalId) clearInterval(this._loginClockIntervalId);
        this._loginClockIntervalId = setInterval(tick, 1000);
    },

    async handleLogin(e) {
        e.preventDefault();

        // .trim() penting khusus di HP - keyboard mobile (terutama Android/
        // Gboard) kadang otomatis menambah spasi tersembunyi di akhir kata
        // saat mengetik/memilih saran kata, yang bikin username tidak match
        // walau kelihatannya sama persis di layar.
        const username = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;

        // Validate
        if (!username || !password) {
            toast.error('Username dan password harus diisi!');
            return;
        }    

        if (typeof toast.clearSticky === 'function') toast.clearSticky(); // buang pesan gagal login sebelumnya
        // Show loading
        const submitBtn = e.target.querySelector('.btn-login');
        submitBtn.classList.add('loading');
        submitBtn.disabled = true;

        try {
            const result = await api.login(username, password);

            let user;
            if (result.success && result.data) {
                // Backend mode - user from API (Employees or Users sheet)
                user = {
                    id: result.data.id,
                    employeeId: result.data.employeeId || null, 
                    username: result.data.username,
                    name: result.data.name,
                    role: result.data.role,
                    employeeRole: result.data.employeeRole || '',
                    department: result.data.department || '',
                    position: result.data.position || '',
                    shift: result.data.shift || '',
                    avatar: result.data.avatar || '',
                    nik: result.data.nik || '',
                    jabatan: result.data.jabatan || '',
                    unitKerja: result.data.unitKerja || '',
                    unitWilayah: result.data.unitWilayah || '',
                    bagian: result.data.bagian || '',
                    pangkat: result.data.pangkat || '',
                    golongan: result.data.golongan || '',
                    sessionToken: result.data.sessionToken || '',
                    operatorScheduleUnit: result.data.operatorScheduleUnit || '',
                    sharedAdminMenus: result.data.sharedAdminMenus || '',
                    statusKaryawan: String(result.data.statusKaryawan || '').toUpperCase(),
                    // TAMBAHAN: dipakai _maybeOfferPasswordChange() di bawah -
                    // lihat mustChangePassword di Auth.gs (handleLogin).
                    mustChangePassword: !!result.data.mustChangePassword,
                    loginTime: new Date().toISOString(),
                    expiresAt: Date.now() + this.SESSION_DURATION_MS
                };
    
            } else {
                toast.show(result.userMessage || result.error || 'Email atau password salah!', 'error', '', 0); // menetap sampai ditutup (x)
                submitBtn.classList.remove('loading');
                submitBtn.disabled = false;
                return;
            }

            this.currentUser = user;
            storage.set('session', user);
            storage.remove('lastHiddenAt');

            // Update UI
            this.updateUserUI();

            // Show app
            this.showApp();
            this.startSessionWatcher();

            toast.success(`Selamat datang, ${user.name}!`);
            // TAMBAHAN: prioritaskan ajakan ganti password (keamanan) di atas
            // ajakan aktifkan sidik jari - supaya 2 modal tidak numpuk
            // bersamaan pas login pertama kali di 1 perangkat baru. Ajakan
            // sidik jari tetap muncul seperti biasa begitu password sudah
            // tidak default lagi.
            if (user.mustChangePassword) {
                this._maybeOfferPasswordChange();
            } else {
                this._maybeOfferBiometricEnrollment(username, password); // NEW
            }
        } catch (error) {
            console.error('Login error:', error);
            toast.error('Terjadi kesalahan saat login');
        } finally {
            submitBtn.classList.remove('loading');
            submitBtn.disabled = false;
        }
    },

    // Sebelumnya pakai confirm() bawaan browser (tampilannya polos/kaku).
    // Sekarang menampilkan modal konfirmasi custom (#modal-logout-confirm)
    // supaya lebih menarik dan konsisten dengan gaya modal lain di aplikasi.
    handleLogout() {
        const modal = document.getElementById('modal-logout-confirm');
        if (modal) {
            modal.style.display = 'flex';
        } else {
            // Fallback kalau elemen modal tidak ada di halaman ini
            if (confirm('Apakah Anda yakin ingin logout?')) this._doLogout();
        }
    },

    cancelLogoutModal() {
        const modal = document.getElementById('modal-logout-confirm');
        if (modal) modal.style.display = 'none';
    },

    confirmLogout() {
        this.cancelLogoutModal();
        this._doLogout();
    },

    _doLogout() {
        this.stopSessionWatcher();
        this.currentUser = null;
        storage.remove('session');
        storage.remove('lastHiddenAt');
        storage.remove('currentPage');
        sessionStorage.removeItem('adminSwitchMode');

        this.showLogin();
        toast.info('Anda telah logout');
    },

    // Sudah lewat IDLE_LOGOUT_MS sejak app terakhir disembunyikan/ditutup?
    _isIdleTimedOut() {
        const lastHidden = storage.get('lastHiddenAt');
        return !!(lastHidden && (Date.now() - lastHidden > this.IDLE_LOGOUT_MS));
    },

    /**
     * Catat kapan app terakhir disembunyikan (tab/app pindah ke background,
     * layar dikunci, atau browser/PWA ditutup) ke localStorage - dipakai
     * _isIdleTimedOut() begitu app dibuka lagi (baik lewat init() setelah
     * app benar-benar ditutup total, maupun langsung di listener di bawah
     * kalau cuma pindah tab/app sebentar lalu balik lagi).
     *
     * 'visibilitychange' menangkap kasus minimize/kunci layar/pindah app
     * lain. 'pagehide' jadi jaring pengaman tambahan khusus utuk kasus tab/
     * browser/PWA benar-benar ditutup (lebih andal dibanding 'beforeunload'
     * di mobile & PWA).
     */
    _startIdleTracking() {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                storage.set('lastHiddenAt', Date.now());
            } else if (document.visibilityState === 'visible') {
                if (this.currentUser && this._isIdleTimedOut()) {
                    this._forceLogoutIdleTimeout();
                } else {
                    storage.remove('lastHiddenAt');
                }
            }
        });
        window.addEventListener('pagehide', () => {
            storage.set('lastHiddenAt', Date.now());
        });
    },

    // Dipanggil kalau terdeteksi app sempat ditutup/di-background lebih
    // dari IDLE_LOGOUT_MS - paksa logout disertai notifikasi yang jelas.
    _forceLogoutIdleTimeout() {
        this.stopSessionWatcher();
        this.currentUser = null;
        storage.remove('session');
        storage.remove('lastHiddenAt');
        storage.remove('currentPage');
        sessionStorage.removeItem('adminSwitchMode');

        this.showLogin();
        toast.show(
            'Sesi Anda berakhir karena aplikasi tidak aktif lebih dari 30 menit. Silakan login kembali.',
            'warning', 'Sesi Berakhir', 6000
        );
    },

    /**
     * Fitur "1 perangkat saja": mulai polling berkala ke server untuk cek
     * apakah sessionToken perangkat ini masih yang terbaru untuk akun ini.
     * Dipanggil setelah login berhasil ATAU setelah sesi lama berhasil
     * dipulihkan (init()). Aman dipanggil berkali-kali - interval/listener
     * lama selalu dibersihkan dulu supaya tidak dobel jalan.
     */
    startSessionWatcher() {
        this.stopSessionWatcher();

        // Tidak ada sessionToken (mis. sesi lama dari sebelum fitur ini ada,
        // atau mode localStorage tanpa backend) - tidak ada yang bisa dicek.
        if (!this.currentUser || !this.currentUser.sessionToken) return;

        // PERBAIKAN PERFORMA (17 September 2026): SEBELUMNYA setInterval
        // di bawah jalan TERUS tiap SESSION_CHECK_INTERVAL_MS tanpa henti,
        // bahkan selagi halaman sedang di-background/tidak dilihat (mis.
        // karyawan pindah ke WhatsApp atau mengunci layar HP-nya) -
        // padahal saat itu tidak ada gunanya terus polling karena
        // karyawannya toh sedang tidak berinteraksi. Sekarang interval
        // ini DIHENTIKAN TOTAL (bukan cuma "dibekukan browser" seperti
        // sebelumnya) begitu halaman tersembunyi, dan baru DIMULAI LAGI
        // begitu halaman terlihat kembali - lewat _startPollingInterval()/
        // _stopPollingInterval() di bawah. Ini murni pengurangan beban ke
        // server (karyawan yang HP-nya sedang tidak dipegang tidak lagi
        // ikut memoling sama sekali) - perilaku yang terlihat karyawan
        // TIDAK berubah: deteksi "akun dipakai di HP lain" tetap jalan
        // normal setiap kali halaman ini aktif/terlihat.
        this._startPollingInterval();

        // Cek langsung saat ini juga kalau halaman KEBETULAN sudah
        // terlihat dari awal (kasus paling umum: baru saja login) -
        // supaya tidak perlu menunggu 1x interval pertama lewat dulu.
        if (document.visibilityState === 'visible') this._checkSessionNow();

        // PENTING: begitu tab ini aktif/terlihat lagi (mis. user membuka
        // HP yang tadi dikunci, atau kembali dari app lain), langsung cek
        // ulang saat itu juga (tidak perlu menunggu interval berikutnya),
        // DAN nyalakan lagi polling berkalanya (yang tadi sengaja
        // dihentikan total saat halaman tersembunyi - lihat di atas).
        // Sebaliknya, begitu halaman disembunyikan, polling berkalanya
        // langsung dihentikan juga.
        this._visibilityHandler = () => {
            if (document.visibilityState === 'visible') {
                this._checkSessionNow();
                this._startPollingInterval();
            } else {
                this._stopPollingInterval();
            }
        };
        document.addEventListener('visibilitychange', this._visibilityHandler);
    },

    // Dipakai startSessionWatcher() di atas - nyalakan setInterval polling
    // sesi HANYA kalau belum jalan (aman dipanggil berkali-kali beruntun,
    // mis. dari visibilitychange, tanpa risiko dobel interval jalan
    // bersamaan).
    _startPollingInterval() {
        if (this._sessionWatcherId) return; // sudah jalan, tidak perlu dobel
        this._sessionWatcherId = setInterval(() => this._checkSessionNow(), this.SESSION_CHECK_INTERVAL_MS);
    },

    // Dipakai startSessionWatcher() (lewat _visibilityHandler) di atas -
    // hentikan setInterval polling sesi TANPA melepas _visibilityHandler-nya
    // sendiri (beda dari stopSessionWatcher() di bawah, yang melepas
    // semuanya sekaligus saat logout/ganti akun).
    _stopPollingInterval() {
        if (this._sessionWatcherId) {
            clearInterval(this._sessionWatcherId);
            this._sessionWatcherId = null;
        }
    },

    async _checkSessionNow() {
        if (!this.currentUser || !this.currentUser.sessionToken) return;
        try {
            const result = await api.validateSession(
                this.currentUser.id,
                this.currentUser.role,
                this.currentUser.sessionToken
            );
            if (result.success && result.data && result.data.valid === false) {
                if (result.data.nonaktif) { this._forceLogoutNonaktif(); return; }
                this._forceLogoutOtherDevice();
            }
        } catch (e) {
            // Gangguan koneksi sesaat - jangan langsung logout paksa, coba
            // lagi di pengecekan berikutnya.
            console.error('Session check error:', e);
        }
    },

    stopSessionWatcher() {
        if (this._sessionWatcherId) {
            clearInterval(this._sessionWatcherId);
            this._sessionWatcherId = null;
        }
        if (this._visibilityHandler) {
            document.removeEventListener('visibilitychange', this._visibilityHandler);
            this._visibilityHandler = null;
        }
    },

    // Dipanggil kalau terdeteksi akun ini sudah login di perangkat lain -
    // paksa logout perangkat ini disertai notifikasi yang jelas kenapa.
    _forceLogoutOtherDevice() {
        this.stopSessionWatcher();
        this.currentUser = null;
        storage.remove('session');
        storage.remove('currentPage');
        sessionStorage.removeItem('adminSwitchMode');

        this.showLogin();
        toast.show(
            'Akun ini baru saja login di perangkat/browser lain, jadi sesi di perangkat ini otomatis di-logout. Silakan login kembali kalau ini bukan Anda.',
            'warning',
            'Login di Perangkat Lain',
            8000
        );
    },

    showApp(isSessionRestore = false) {
        const loginContainer = document.getElementById('login-container');
        const appContainer = document.getElementById('app-container');

        if (loginContainer && appContainer) {
            loginContainer.style.display = 'none';
            appContainer.classList.remove('hidden');

            // Update user UI first
            this.updateUserUI();

            // Isi notifikasi dengan data nyata
            if (window.notifications) notifications.init();

            // Badge kecil "menunggu approval" di menu Absensi (titik oranye)
            // - muncul kalau karyawan ini punya Surat Tugas/SPPD yang masih
            // pending, sama cadence-nya dengan notifications.init() di atas.
            // Aman dipanggil untuk akun admin juga (kalau tidak ada SPPD
            // miliknya sendiri, badge-nya cuma tidak pernah muncul).
            if (window.absensi && typeof absensi.refreshSuratTugasBadge === 'function') {
                absensi.refreshSuratTugasBadge();
            }

            // Selalu reset mode karyawan saat showApp (login baru)
            sessionStorage.removeItem('adminSwitchMode');
            const banner = document.getElementById('admin-switch-banner');
            const switchBtn = document.getElementById('btn-switch-to-employee');
            if (banner) banner.style.display = 'none';
            if (switchBtn) switchBtn.style.display = '';
                        
            // Show appropriate menu based on role
            const employeeMenu = document.getElementById('employee-menu');
            const adminMenu = document.getElementById('admin-menu-nav');
            const bottomNav = document.getElementById('bottom-nav');

            if (this.currentUser && this.currentUser.role === 'admin') {
                // Show admin menu, hide employee menu
                if (employeeMenu) employeeMenu.classList.add('hidden');
                if (adminMenu) adminMenu.classList.remove('hidden');
                if (bottomNav) bottomNav.style.display = 'none';

                // Navigate to admin dashboard - CUMA kalau ini login baru,
                // bukan restore sesi (refresh halaman) - supaya refresh
                // tidak selalu balik ke dashboard, tetap di halaman terakhir.
                if (!isSessionRestore) router.navigate('admin-dashboard');
            } else {
                // Show employee menu, hide admin menu
                if (employeeMenu) employeeMenu.classList.remove('hidden');
                if (adminMenu) adminMenu.classList.add('hidden');
                if (bottomNav) bottomNav.style.display = window.innerWidth <= 768 ? 'flex' : 'none';

                // Navigate to employee dashboard - sama, cuma untuk login baru
                if (!isSessionRestore) router.navigate('dashboard');
            }

            // Menu approval terpisah untuk tiap tahap: Asmen, Manajer, Direktur.
            // Dipanggil di LUAR if/else di atas (bukan cuma di cabang employee),
            // karena akun rangkap seperti Admin yang juga Asmen/Manajer punya
            // currentUser.role === 'admin' di level atas - employeeRole-nya baru
            // kepakai lewat isAsmen()/isManajer()/isDirektur() begitu masuk Mode
            // Karyawan. Fungsi ini juga dipanggil ulang oleh admin-switch.js
            // setiap kali Mode Karyawan diaktifkan/dinonaktifkan.
            this.updateApprovalNav();

            // Ambil hak "Menu Admin yang dibagikan" TERBARU dari server (tanpa
            // perlu login ulang) - lihat refreshSharedMenus().
            this.refreshSharedMenus();

            // Initialize mobile
            if (window.mobile) {
                window.mobile.handleResize();
            }
        }
    },

    showLogin() {
        const loginContainer = document.getElementById('login-container');
        const appContainer = document.getElementById('app-container');

        if (loginContainer && appContainer) {
            appContainer.classList.add('hidden');
            loginContainer.style.display = 'flex';

            // Reset form
            const loginForm = document.getElementById('login-form');
            if (loginForm) loginForm.reset();
        }

        // PENTING: router.js mengubah document.title jadi "<Judul Halaman> -
        // <Nama Perusahaan>" (mis. "Rekap Absensi - Portal Karyawan...")
        // setiap kali pindah halaman, tapi tidak pernah direset balik saat
        // logout - jadi tab browser tetap menampilkan judul halaman terakhir
        // walau user sudah kembali ke layar login. Reset di sini supaya tab
        // langsung sesuai lagi begitu logout (manual, sesi habis, atau
        // dipaksa logout dari perangkat lain).
        const company = storage.get('company', { name: 'Portal Karyawan' });
        document.title = company.name;
    },

    // Sesi dianggap kedaluwarsa kalau tidak punya expiresAt (data lama sebelum
    // fitur ini ada) atau waktunya sudah lewat.
    isSessionExpired(session) {
        return !session.expiresAt || Date.now() > session.expiresAt;
    },

    updateUserUI() {
        if (!this.currentUser) return;

        // Update user info in sidebar
        const userNameEl = document.getElementById('user-name');
        const userRoleEl = document.getElementById('user-role');
        const userAvatarEl = document.getElementById('user-avatar');
        const welcomeNameEl = document.getElementById('welcome-name');

        if (userNameEl) userNameEl.textContent = this.currentUser.name;
        if (userRoleEl) userRoleEl.textContent = this.currentUser.role === 'admin' ? 'Administrator' : (this.currentUser.jabatan || 'Karyawan');
        if (userAvatarEl) userAvatarEl.src = getAvatarUrl(this.currentUser);
        if (welcomeNameEl) welcomeNameEl.textContent = this.currentUser.name.split(' ')[0];
    },

    async openProfileModal() {
        const modal = document.getElementById('modal-profile');
        if (!modal) return;

        const user = this.currentUser;
        if (!user) return;

        const contentEl = document.getElementById('profile-detail-content');

        // Sama seperti profileManager.myId di js/profile.js: untuk akun Admin,
        // `id` di sesi login adalah ID di sheet "Users" (bukan Employees),
        // jadi harus dipetakan lewat `employeeId`. Untuk staff/asmen/manajer
        // biasa, `id` di sesi memang sudah = ID Employees.
        const myId = (user.role === 'admin') ? (user.employeeId || null) : user.id;

        if (!myId) {
            if (contentEl) {
                contentEl.innerHTML = `
                    <div style="text-align:center;margin-bottom:1.5rem;">
                        <img src="${getAvatarUrl(user)}" style="width:90px;height:90px;border-radius:50%;object-fit:cover;border:3px solid var(--color-primary);">
                        <h3 style="margin-top:0.75rem;font-size:1.1rem;">${user.name || '-'}</h3>
                        <p style="color:var(--text-muted);font-size:0.85rem;">${user.role === 'admin' ? 'Administrator' : (user.jabatan || 'Karyawan')}</p>
                    </div>
                    <p style="text-align:center;color:var(--text-muted);font-size:0.85rem;">Akun ini belum terhubung ke data karyawan di menu Data Karyawan.</p>
                `;
            }
        } else {
            try {
                const result = await api.getKaryawanDetail(myId);
                if (result.success && result.data) {
                    if (contentEl) contentEl.innerHTML = this.renderProfileDetailHtml(result.data);
                } else if (contentEl) {
                    contentEl.innerHTML = '<p style="text-align:center;color:var(--text-muted);font-size:0.85rem;">Gagal memuat data profil.</p>';
                }
            } catch (e) {
                console.error('Error load profil:', e);
                if (contentEl) contentEl.innerHTML = '<p style="text-align:center;color:var(--text-muted);font-size:0.85rem;">Terjadi kesalahan saat memuat profil.</p>';
            }
        }

        // Clear password form
        document.getElementById('old-password').value = '';
        document.getElementById('new-password').value = '';
        document.getElementById('confirm-password').value = '';

        modal.style.display = 'flex';
    },

    // Membangun markup detail profil, identik dengan modal "Detail Karyawan"
    // di js/karyawan.js (karyawanManager.viewDetail), tanpa tombol "Edit Data".
    renderProfileDetailHtml(p) {
        const keluarga = p.keluarga || [];
        const pasangan = keluarga.find(k => k.tipe === 'pasangan');
        const ayah     = keluarga.find(k => k.tipe === 'ayah');
        const ibu      = keluarga.find(k => k.tipe === 'ibu');
        const anak     = keluarga.filter(k => k.tipe === 'anak');

        const colors = ['#F59E0B','#3B82F6','#10B981','#EF4444','#8B5CF6'];
        const color  = colors[(p.nama || '').charCodeAt(0) % colors.length];
        const initials = (p.nama || 'P').split(' ').map(w => w[0]).join('').substring(0,2).toUpperCase();

        const fotoHtml = p.foto
            ? `<img src="${p.foto}" style="width:90px;height:90px;border-radius:50%;object-fit:cover;border:3px solid var(--color-primary);">`
            : `<div style="width:90px;height:90px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-size:1.8rem;font-weight:700;margin:0 auto;">${initials}</div>`;

        const field = (label, value) => value
            ? `<div style="display:flex;padding:8px 0;border-bottom:1px solid var(--border-color);">
                    <span style="min-width:160px;color:var(--text-muted);font-size:0.85rem;">${label}</span>
                    <span style="font-weight:500;font-size:0.85rem;">${value}</span>
               </div>`
            : '';

        const statusColor = p.statusKaryawan === 'AKTIF' ? '#10B981' : '#F59E0B';

        this._profileData = p; // dipakai printCV()

        return `
            <div style="text-align:center;margin-bottom:1.5rem;">
                ${fotoHtml}
                <h3 style="margin-top:0.75rem;font-size:1.1rem;">${p.nama || '-'}</h3>
                <p style="color:var(--text-muted);font-size:0.85rem;">${p.jabatan || ''} — ${p.unitWilayah || ''}</p>
                <span style="background:${statusColor}20;color:${statusColor};padding:3px 12px;border-radius:20px;font-size:0.8rem;font-weight:600;">${p.statusKaryawan || ''}</span>
                <div style="margin-top:0.9rem;">
                    <button type="button" class="btn-primary btn-sm" onclick="auth.printCV()">
                        <i class="fas fa-print"></i><span> Cetak CV</span>
                    </button>
                </div>
            </div>

            <div style="margin-bottom:1.5rem;">
                <div style="font-weight:600;color:var(--color-primary);margin-bottom:0.5rem;font-size:0.9rem;">
                    <i class="fas fa-user"></i> DATA PRIBADI
                </div>
                ${field('NIK', p.nik)}
                ${field('Jenis Kelamin', p.jenisKelamin)}
                ${field('Status Pernikahan', p.statusPernikahan === 'K' ? 'Kawin' : p.statusPernikahan === 'TK' ? 'Belum Kawin' : p.statusPernikahan)}
                ${field('Tempat, Tgl Lahir', p.tempatLahir && p.tanggalLahir ? `${p.tempatLahir}, ${p.tanggalLahir}` : '')}
                ${field('Golongan Darah', p.golonganDarah)}
                ${field('No. KTP', p.ktp)}
                ${field('NPWP', p.npwp)}
                ${field('No. BPJS Kesehatan', p.bpjsKesehatan)}
                ${field('No. BPJS Ketenagakerjaan', p.bpjsKetenagakerjaan)}
                ${field('No. Dapenma', p.dapenma)}
                ${field('SIM Kendaraan', p.simKendaraan)}
                ${field('No. Telp', p.noTelp)}
                ${field('Email', p.email)}
                ${field('Alamat Rumah', p.alamatRumah)}
            </div>

            <div style="margin-bottom:1.5rem;">
                <div style="font-weight:600;color:var(--color-primary);margin-bottom:0.5rem;font-size:0.9rem;">
                    <i class="fas fa-briefcase"></i> DATA KEPEGAWAIAN
                </div>
                ${field('Status Pekerjaan', p.statusPekerjaan)}
                ${field('Pendidikan', p.pendidikan)}
                ${field('Jabatan', p.jabatan)}
                ${field('Unit Wilayah', p.unitWilayah)}
                ${field('Pangkat', p.pangkat)}
                ${field('Golongan', p.golongan)}
                ${field('Gaji Pokok', p.gajiPokok ? 'Rp ' + Number(p.gajiPokok).toLocaleString('id-ID') : '')}
                ${field('Terhitung Mulai', p.terhitungMulai)}
                ${field('Masa Kerja', p.masaKerja)}
                ${field('Tahun Pensiun', p.tahunPensiun)}
                ${field('Jadwal', p.shift)}
            </div>

            ${(p.fileSK || p.fileKTP || p.fileIjazah || p.fileSertifikat) ? `
            <div style="margin-bottom:1.5rem;">
                <div style="font-weight:600;color:var(--color-primary);margin-bottom:0.5rem;font-size:0.9rem;">
                    <i class="fas fa-folder-open"></i> BERKAS DOKUMEN
                </div>
                ${p.fileSK ? field('Surat SK', `<a href="${p.fileSK}" target="_blank" style="color:var(--color-primary);"><i class="fas fa-file-pdf"></i> Lihat Berkas</a>`) : ''}
                ${p.fileKTP ? field('KTP', `<a href="${p.fileKTP}" target="_blank" style="color:#3B82F6;"><i class="fas fa-id-card"></i> Lihat Berkas</a>`) : ''}
                ${p.fileIjazah ? field('Ijazah', `<a href="${p.fileIjazah}" target="_blank" style="color:#10B981;"><i class="fas fa-graduation-cap"></i> Lihat Berkas</a>`) : ''}
                ${p.fileSertifikat ? field('Sertifikat', `<a href="${p.fileSertifikat}" target="_blank" style="color:#F59E0B;"><i class="fas fa-certificate"></i> Lihat Berkas</a>`) : ''}
            </div>` : ''}

            ${keluarga.length > 0 ? `
            <div style="margin-bottom:1.5rem;">
                <div style="font-weight:600;color:var(--color-primary);margin-bottom:0.5rem;font-size:0.9rem;">
                    <i class="fas fa-users"></i> DATA KELUARGA
                </div>
                ${field('Pasangan', pasangan?.nama)}
                ${anak.map((a, i) => field(`Anak ke-${i+1}`, a.nama)).join('')}
                ${field('Nama Ayah', ayah?.nama)}
                ${field('Nama Ibu', ibu?.nama)}
            </div>` : ''}
        `;
    },

    // ===== Cetak CV (A4, format baku: Curriculum Vitae bernomor 1-9) =====
    async printCV() {
        const p = this._profileData;
        if (!p) { toast.error('Data profil belum dimuat'); return; }
        // Buka jendela dulu (sebelum await) supaya tidak diblokir popup-blocker
        const w = window.open('', '_blank');
        if (!w) { toast.error('Popup diblokir browser. Izinkan popup untuk mencetak CV.'); return; }
        w.document.open();
        w.document.write('<p style="font-family:Arial;padding:20px;">Menyiapkan CV...</p>');
        w.document.close();

        // Riwayat Pendidikan (tab Pendidikan) & Riwayat Pekerjaan (tab Riwayat Mutasi)
        let pendidikan = [], mutasi = [], riwayatKaryawan = [];
        try {
            const [rp, rm, rk] = await Promise.all([
                api.getRiwayatPendidikan(p.id),
                api.getRiwayatMutasi(p.id),
                api.getRiwayatKaryawan(p.id).catch(() => null)
            ]);
            pendidikan = (rp && rp.success && rp.data) ? rp.data : [];
            mutasi = (rm && rm.success && rm.data) ? rm.data : [];
            riwayatKaryawan = (rk && rk.success && rk.data) ? rk.data : [];
        } catch (err) {
            console.error('Error load riwayat untuk CV:', err);
        }

        w.document.open();
        w.document.write(this._cvHtml(p, pendidikan, mutasi, riwayatKaryawan));
        w.document.close();
        setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* abaikan */ } }, 300);
    },

    // [DIUBAH 2026-10-19] Format CV dibuat POLOS (tanpa logo, foto, warna
    // maupun kolom samping) - hanya Curriculum Vitae bernomor 1-9 seperti
    // format baku di kantor, ditutup tanda tangan "Karyawan/ti PDAM".
    // [DIUBAH 2026-10-29] Ditambah baris Bagian & Sub Bidang / Seksi tepat di bawah Jabatan
    // (penomoran baris otomatis mengikuti urutan, jadi sekarang 1-11).
    _cvHtml(p, pendidikan, mutasi, riwayatKaryawan) {
        const e = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const tglPanjang = v => {
            const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
            return m ? `${parseInt(m[3], 10)} ${BULAN[parseInt(m[2], 10) - 1] || ''} ${m[1]}` : String(v || '');
        };
        const th = v => { const m = String(v || '').match(/\d{4}/); return m ? m[0] : ''; };

        const tgl = tglPanjang(p.tanggalLahir);
        // Tanggal cetak (hari ini) untuk baris "Amuntai, <tanggal>" di atas tanda tangan
        const now = new Date();
        const tglCetak = `${now.getDate()} ${BULAN[now.getMonth()]} ${now.getFullYear()}`; // pakai tanggal lokal perangkat (bukan UTC)
        const ttl = (p.tempatLahir && tgl) ? `${p.tempatLahir}, ${tgl}` : (p.tempatLahir || tgl || '');
        const gol = [p.pangkat, p.golongan].filter(Boolean).join('/');

        // Riwayat Pendidikan (tab Pendidikan), urut SD -> S3
        const urut = { SD: 1, SMP: 2, SMA: 3, SLTA: 3, SMK: 3, D3: 4, D4: 5, S1: 6, S2: 7, S3: 8 };
        const pend = (pendidikan || []).slice().sort((x, y) => (urut[x.jenjang] || 99) - (urut[y.jenjang] || 99));
        const pendHtml = pend.length ? `<table class="sub">${pend.map(r =>
            `<tr><td class="c1">Lulus ${e(r.jenjang)}</td><td class="c2">: Tahun ${e(r.tahunLulus || '-')}</td><td class="c3">di ${e(r.namaSekolah || '-')}${r.jurusan ? ' (' + e(r.jurusan) + ')' : ''}</td></tr>`).join('')}</table>` : '';

        // Riwayat Pekerjaan/Jabatan: disusun dari tab Riwayat Mutasi
        // (Jabatan Lama -> Jabatan Baru, "Terhitung Tanggal"). Tahun MULAI
        // jabatan pertama diambil dari data profil yang ada, urut prioritas:
        // Terhitung Mulai (Kekaryawanan) -> TMT Capeg paling awal (Riwayat
        // Karyawan). Kalau tidak ada mutasi sama sekali, ditampilkan jabatan
        // saat ini saja. Tahun yang tidak diketahui TIDAK ditulis "-".
        const tmtCapegAwal = (riwayatKaryawan || []).map(r => th(r.tmtCapeg)).filter(Boolean).sort()[0] || '';
        const tahunMulai = th(p.terhitungMulai) || tmtCapegAwal;
        const mts = (mutasi || []).filter(m => m.tanggalSurat && (m.unorAsal || m.unorBaru)).slice()
            .sort((x, y) => String(x.tanggalSurat).localeCompare(String(y.tanggalSurat)));
        const kerja = [];
        if (mts.length) {
            if (mts[0].unorAsal) kerja.push({ jab: mts[0].unorAsal, dari: tahunMulai, sd: th(mts[0].tanggalSurat) });
            mts.forEach((m, i) => {
                if (!m.unorBaru) return;
                kerja.push({ jab: m.unorBaru, dari: th(m.tanggalSurat), sd: i + 1 < mts.length ? th(mts[i + 1].tanggalSurat) : 'sekarang' });
            });
        } else if (p.jabatan) {
            kerja.push({ jab: p.jabatan, dari: tahunMulai, sd: 'sekarang' });
        }
        const periode = k => k.dari ? `Tahun ${e(k.dari)} s/d ${e(k.sd)}` : `s/d ${e(k.sd)}`;
        const kerjaHtml = kerja.length ? `<table class="sub">${kerja.map(k =>
            `<tr><td class="k1">${e(k.jab)}</td><td class="k2">${periode(k)}</td></tr>`).join('')}</table>` : '';

        const alamatKantor = 'Jalan Palang Merah No.319 A, Kelurahan Murung Sari, Kecamatan Amuntai Tengah<br>Kode Pos : 71414 Email : pttirtaagungamuntai@gmail.com<br>Telpon 0527 61345 &nbsp; Fax : 0527 63057';
        const rumah = [e(p.alamatRumah || ''), p.email ? 'Email : ' + e(p.email) : '', p.noTelp ? 'Telp. : ' + e(p.noTelp) : ''].filter(Boolean).join('<br>');

        const rows = [
            ['Nama Lengkap', e(p.nama)],
            ['Tempat/tgl lahir', e(ttl)],
            ['Jabatan', e(p.jabatan)],
            ['Bagian', e(p.bagian)],
            ['Sub Bidang / Seksi', e(p.subBidang)],
            ['Pangkat/Golongan', e(gol)],
            ['Alamat Kantor', alamatKantor],
            ['Alamat rumah', rumah],
            ['Agama', e(p.agama)],
            ['Riwayat Pendidikan', pendHtml],
            ['Riwayat Pekerjaan/ Jabatan', kerjaHtml]
        ].map((r, i) => `<tr><td class="no">${i + 1}.</td><td class="lb">${r[0]}</td><td class="sp">:</td><td class="vl">${r[1] || ''}</td></tr>`).join('');

        const css = `
@page{size:A4;margin:20mm 18mm}
*{box-sizing:border-box}
body{font-family:'Times New Roman',Times,serif;font-size:12pt;color:#000;background:#fff;margin:0;line-height:1.35}
h1{font-size:13pt;text-align:center;text-decoration:underline;margin:0 0 14mm;letter-spacing:.3px}
table{border-collapse:collapse;width:100%}
td{vertical-align:top;padding:1.6mm 0}
.no{width:7mm}
.lb{width:48mm}
.sp{width:5mm}
table.sub{width:100%}
table.sub td{padding:0 1mm 0 0}
.c1{width:28mm}.c2{width:32mm}
.k1{width:62%}.k2{width:38%}
.ttd{margin:16mm 0 0 auto;width:68mm;text-align:center}
.ttd .nm{margin-top:24mm;font-weight:bold;text-decoration:underline}
@media screen{body{max-width:210mm;margin:0 auto;padding:20mm 18mm}}
`;

        return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>CV - ${e(p.nama || 'Karyawan')}</title><style>${css}</style></head><body>
<h1>CURRICULUM VITAE</h1>
<table>${rows}</table>
<div class="ttd">
  <div>Amuntai, ${e(tglCetak)}</div>
  <div class="nm">${e(p.nama || '')}</div>
  <div>${p.nik && p.nik !== '-' ? 'NIK. ' + e(p.nik) : ''}</div>
</div>
</body></html>`;
    },

    async handleChangePassword() {
        const oldPwd = document.getElementById('old-password').value;
        const newPwd = document.getElementById('new-password').value;
        const confirmPwd = document.getElementById('confirm-password').value;

        if (!oldPwd || !newPwd || !confirmPwd) {
            toast.error('Semua field password harus diisi!');
            return;
        }
        if (newPwd !== confirmPwd) {
            toast.error('Password baru dan konfirmasi tidak cocok!');
            return;
        }
        if (newPwd.length < 4) {
            toast.error('Password minimal 4 karakter!');
            return;
        }

        try {
            const result = await api.changePassword(this.currentUser.id, oldPwd, newPwd);
            if (result.success) {
                toast.success('Password berhasil diubah!');
                document.getElementById('old-password').value = '';
                document.getElementById('new-password').value = '';
                document.getElementById('confirm-password').value = '';
            } else {
                toast.error(result.error || 'Gagal mengubah password');
            }
        } catch (error) {
            console.error('Error changing password:', error);
            toast.error('Terjadi kesalahan');
        }
    },

    togglePasswordVisibility() {
        const passwordInput = document.getElementById('login-password');
        const toggleBtn = document.getElementById('toggle-password');

        if (passwordInput.type === 'password') {
            passwordInput.type = 'text';
            toggleBtn.innerHTML = '<i class="fas fa-eye-slash"></i>';
        } else {
            passwordInput.type = 'password';
            toggleBtn.innerHTML = '<i class="fas fa-eye"></i>';
        }
    },

    // Menu approval terpisah untuk tiap tahap: Asmen, Manajer, Direktur.
    // Masing-masing hanya muncul untuk role yang sesuai (lihat isAsmen/isManajer/
    // isDirektur - keduanya sadar soal Mode Karyawan untuk akun rangkap admin).
    // Dipanggil dari showApp() (login) dan dari admin-switch.js (tiap kali Mode
    // Karyawan diaktifkan/dinonaktifkan), karena hasil isAsmen() dkk. bisa berubah
    // begitu adminSwitchMode berubah.
    updateApprovalNav() {
        const navApprovalAsmen = document.getElementById('nav-approval-asmen');
        if (navApprovalAsmen) navApprovalAsmen.classList.toggle('hidden', !this.isAsmen());

        const navApprovalManajer = document.getElementById('nav-approval-manajer');
        if (navApprovalManajer) navApprovalManajer.classList.toggle('hidden', !this.isManajer());

        // [TAMBAHAN] Menu Approval Direktur SEKARANG juga muncul untuk Admin
        // (isAdmin(), BUKAN cuma Direktur asli lewat isDirektur()) - Direktur
        // jarang buka aplikasi, jadi Admin perlu bisa mewakili approve tahap
        // ini. Backend (Izin.gs/Leave.gs) memang sudah menerima
        // approver.role === 'admin' persis di tahap Direktur ini - lihat
        // submitApproval() di izin.js/cuti.js, yang mengganti nama approver
        // jadi literal "Admin" (bukan nama asli admin yang login) supaya
        // jejaknya jelas ini pengajuan yang diwakilkan, bukan disetujui
        // Direktur sendiri.
        const navApprovalDirektur = document.getElementById('nav-approval-direktur');
        if (navApprovalDirektur) navApprovalDirektur.classList.toggle('hidden', !(this.isDirektur() || this.isAdmin()));

        // Bottom nav (mobile) - item "Approval" khusus untuk Asmen, Manajer & Direktur
        const bottomNavApprovalAsmen = document.getElementById('bottom-nav-approval-asmen');
        if (bottomNavApprovalAsmen) bottomNavApprovalAsmen.classList.toggle('hidden', !this.isAsmen());

        const bottomNavApprovalManajer = document.getElementById('bottom-nav-approval-manajer');
        if (bottomNavApprovalManajer) bottomNavApprovalManajer.classList.toggle('hidden', !this.isManajer());

        // [TAMBAHAN] Sama seperti nav-approval-direktur di atas.
        const bottomNavApprovalDirektur = document.getElementById('bottom-nav-approval-direktur');
        if (bottomNavApprovalDirektur) bottomNavApprovalDirektur.classList.toggle('hidden', !(this.isDirektur() || this.isAdmin()));

        // Menu "Jadwal Jaga Operator" versi Asmen - beda dari menu admin
        // (yang ada di sidebar Menu Admin & selalu bisa akses semua unit).
        // Ini cuma muncul untuk Asmen (isAsmen(), sudah sadar Mode Karyawan)
        // YANG DITUNJUK admin sebagai pemegang jadwal 1 unit tertentu
        // (operatorScheduleUnit tidak kosong - lihat Data Karyawan).
        const navJadwalOperatorAsmen = document.getElementById('nav-jadwal-jaga-operator-asmen');
        if (navJadwalOperatorAsmen) {
            const showForAsmen = this.isAsmen() && !!(this.currentUser && this.currentUser.operatorScheduleUnit);
            navJadwalOperatorAsmen.classList.toggle('hidden', !showForAsmen);
        }

        // Menu "Tukar Jadwal Jaga": petugas operator (Jenis Jadwal Operator/SATPAM/TRD) dan
        // manajer (calon approver - Manajer Operasi dan Jaringan). Di menu admin selalu tampil.
        const navTukarJadwal = document.getElementById('nav-tukar-jadwal');
        if (navTukarJadwal) {
            const sh = String((this.currentUser && this.currentUser.shift) || '').trim().toLowerCase();
            const isOperatorUser = sh.startsWith('operator') || sh === 'satpam' || sh === 'trd';
            // Manajer hanya melihat menu ini kalau memang calon approver (Manajer Operasi dan
            // Jaringan, atau manajer yang ditunjuk Asmen unit) - manajer lain (mis. Keuangan) tidak.
            // [DIUBAH] Untuk role Manajer, menu ini HANYA untuk Manajer Operasi dan Jaringan.
            const mgrApprover = this.isManajer() && this._isMgrOperasiJaringan(); // Manajer: lihat rekap saja
            // [TAMBAHAN] Asmen/Jafung pemegang unit Jadwal Jaga Operator = yang MENYETUJUI tukar jadwal.
            const uAs = this.currentUser || {};
            const jabAs = String(uAs.jabatan || '').toUpperCase();
            const asmenJafung = !this.isManajer() && !!uAs.operatorScheduleUnit && (this.isAsmen() || jabAs.indexOf('FUNGSIONAL') !== -1 || jabAs.indexOf('JAFUNG') !== -1);
            navTukarJadwal.classList.toggle('hidden', !((isOperatorUser && !this.isManajer()) || mgrApprover || asmenJafung));
        }

        // Menu "Jadwal Jaga Operator" versi Manajer (BACA SAJA, js/jadwal-jaga-manajer.js).
        // Tampil untuk semua Manajer; aturan yang sama dicek server di _jjmBolehLihat()
        // (Jadwaljagamanajer.gs).
        const navJadwalJagaManajer = document.getElementById('nav-jadwal-jaga-manajer');
        if (navJadwalJagaManajer) navJadwalJagaManajer.classList.toggle('hidden', !this.isManajer());

        this.updateSharedMenuNav();
    },

    // [TAMBAHAN] Manajer Operasi dan Jaringan (jabatan/bagian memuat OPERASI atau JARINGAN).
    _isMgrOperasiJaringan() {
        const u = this.currentUser || {};
        const t = (String(u.jabatan || '') + ' ' + String(u.bagian || '')).toUpperCase();
        return t.indexOf('OPERASI') !== -1 || t.indexOf('JARINGAN') !== -1;
    },

    // Apakah manajer ini approver Tukar Jadwal Jaga? Jabatan/bagian memuat OPERASI/JARINGAN -> ya
    // (sama dengan aturan server). Manajer lain ditanyakan ke server SEKALI (hasil di-cache),
    // lalu menu ditampilkan kalau ternyata ditunjuk sebagai approver.
    _isTukarJadwalApprover(navEl) {
        const u = this.currentUser || {};
        const t = (String(u.jabatan || '') + ' ' + String(u.bagian || '')).toUpperCase();
        if (t.indexOf('OPERASI') !== -1 || t.indexOf('JARINGAN') !== -1) return true;
        const key = String(u.employeeId || u.id || '');
        if (!this._tjApproverCache) this._tjApproverCache = {};
        if (key in this._tjApproverCache) return this._tjApproverCache[key];
        if (!this._tjApproverAsking && typeof api !== 'undefined' && api.getTukarJadwalContext) {
            this._tjApproverAsking = true;
            api.getTukarJadwalContext().then(res => {
                const ok = !!(res && res.success && res.data && res.data.isApprover);
                this._tjApproverCache[key] = ok;
                if (ok && navEl) navEl.classList.remove('hidden');
            }).catch(() => { this._tjApproverCache[key] = false; /* menu tetap tersembunyi */ }).finally(() => { this._tjApproverAsking = false; });
        }
        return false;
    },

    // Menu Admin yang DIBAGIKAN Admin ke karyawan ini (Data Karyawan > Edit >
    // tab Kekaryawanan > "Bagikan Menu Admin"). Disimpan di kolom
    // sharedAdminMenus (teks dipisah koma berisi nama halaman, mis.
    // "attendance-reports,leave-reports"). Akun Admin sendiri tidak
    // memakai ini (menunya sudah lengkap di Menu Admin), jadi selalu false
    // untuk role 'admin' - termasuk saat admin masuk Mode Karyawan.
    hasSharedMenu(page) {
        const u = this.currentUser;
        if (!u || u.role === 'admin') return false;
        return String(u.sharedAdminMenus || '').split(',').map(s => s.trim()).filter(Boolean).includes(page);
    },

    // Sinkronkan sharedAdminMenus dengan data terbaru di server, supaya Admin
    // yang baru membagikan/mencabut menu langsung berlaku di akun karyawan
    // itu begitu aplikasinya dibuka/di-refresh/tab kembali aktif - tanpa
    // harus logout-login dulu. Gagal jaringan = diam saja, pakai data sesi.
    async refreshSharedMenus() {
        const u = this.currentUser;
        if (!u || u.role === 'admin' || !u.id) return;
        const now = Date.now();
        if (this._lastSharedMenuSync && now - this._lastSharedMenuSync < 30000) return;
        this._lastSharedMenuSync = now;
        try {
            const res = await api.getKaryawanDetail(u.id);
            if (!res || !res.success || !res.data || !this.currentUser || this.currentUser.id !== u.id) return;
            const latest = String(res.data.sharedAdminMenus || '');
            if (latest !== String(u.sharedAdminMenus || '')) {
                u.sharedAdminMenus = latest;
                storage.set('session', u);
            }
            // Status Pekerjaan terbaru (menu Kontrak hanya untuk Outsourcing).
            const sp = String(res.data.statusPekerjaan || '');
            if (sp !== String(u.statusPekerjaan || '')) {
                u.statusPekerjaan = sp;
                storage.set('session', u);
            }
            // Status Karyawan terbaru: Non Aktif -> keluar paksa; Pensiun -> menu dibatasi.
            const st = String(res.data.statusKaryawan || 'AKTIF').toUpperCase().replace(/[\s_-]+/g, '');
            if (st === 'NONAKTIF') { this._forceLogoutNonaktif(); return; }
            if (st !== String(u.statusKaryawan || '')) {
                u.statusKaryawan = st;
                storage.set('session', u);
            }
            this.updateSharedMenuNav();
        } catch (err) { /* abaikan - pakai data sesi yang ada */ }
    },

    // [TAMBAHAN] Karyawan berstatus PENSIUN: hanya Dashboard & Edit Profil yang boleh diakses.
    // (Admin yang masuk Mode Karyawan tidak dibatasi.)
    PENSIUN_PAGES: ['dashboard', 'profile'],
    isPensiun() {
        const u = this.currentUser;
        return !!u && u.role !== 'admin' && String(u.statusKaryawan || '').toUpperCase() === 'PENSIUN';
    },
    applyStatusRestriction() {
        if (!document.getElementById('pensiun-style')) {
            const st = document.createElement('style');
            st.id = 'pensiun-style';
            st.textContent = 'body.is-pensiun .nav-item:not([data-page="dashboard"]):not([data-page="profile"]),'
                + 'body.is-pensiun .nav-group,body.is-pensiun [data-shared-menu],'
                + 'body.is-pensiun .bottom-nav-item:not([data-page="dashboard"]):not([data-page="profile"]):not(#bottom-nav-logout),'
                + 'body.is-pensiun #bottom-nav-more{display:none!important}';
            document.head.appendChild(st);
        }
        const p = this.isPensiun();
        document.body.classList.toggle('is-pensiun', p);
        if (p && typeof dashboard !== 'undefined' && dashboard._applyPensiunHero) dashboard._applyPensiunHero();
        if (p && typeof router !== 'undefined' && !this.PENSIUN_PAGES.includes(router.currentPage)) {
            router.navigate('dashboard');
        }
    },

    // [TAMBAHAN] Akun diubah Admin jadi Non Aktif saat sedang login -> keluar paksa dengan pesan jelas.
    _forceLogoutNonaktif() {
        this.stopSessionWatcher();
        this.currentUser = null;
        storage.remove('session');
        storage.remove('currentPage');
        sessionStorage.removeItem('adminSwitchMode');
        document.body.classList.remove('is-pensiun');
        this.showLogin();
        toast.show('Akun Anda sudah Non Aktif sehingga tidak dapat digunakan lagi. Silakan hubungi Admin.', 'warning', 'Akun Non Aktif', 0);
    },

    updateSharedMenuNav() {
        this.applyStatusRestriction();
        document.querySelectorAll('[data-shared-menu]').forEach(el => {
            el.classList.toggle('hidden', !this.hasSharedMenu(el.dataset.sharedMenu));
        });
        // Menu Kontrak (PKWT) di sidebar karyawan: hanya untuk Status Pekerjaan "Outsourcing".
        const navKontrak = document.getElementById('nav-kontrak');
        if (navKontrak) {
            const sp = String((this.currentUser && this.currentUser.statusPekerjaan) || '').trim().toLowerCase();
            navKontrak.classList.toggle('hidden', sp !== 'outsourcing');
        }
    },

    isLoggedIn() {
        return this.currentUser !== null;
    },

    isAdmin() {
        // Jika sedang dalam mode karyawan, kembalikan false
        // agar semua fitur karyawan berjalan normal untuk admin
        if (sessionStorage.getItem('adminSwitchMode') === 'true') return false;
        return this.currentUser && this.currentUser.role === 'admin';
    },

    isManager() {
        if (sessionStorage.getItem('adminSwitchMode') === 'true') return false;
        return this.currentUser && this.currentUser.role === 'manager';
    },

    // Role Bahasa Indonesia yang dipakai alur approval Izin bertingkat
    // (Asmen -> Manajer -> Direktur). Terpisah dari isManager() lama
    // ('manager' bahasa Inggris) yang masih dipakai skema Cuti.
    //
    // Catatan khusus akun rangkap (misal admin yang juga Asmen/Manajer,
    // seperti M. Azemi): saat login sebagai Admin, currentUser.role selalu
    // 'admin'. Jabatan aslinya (asmen/manajer/direktur) disimpan terpisah di
    // currentUser.employeeRole (lihat Auth.gs). Begitu admin masuk "Mode
    // Karyawan", kita cek employeeRole itu - BUKAN role - supaya menu
    // approval yang sesuai muncul.
    isAsmen() {
        if (sessionStorage.getItem('adminSwitchMode') === 'true') {
            return this.currentUser && this.currentUser.employeeRole === 'asmen';
        }
        return this.currentUser && this.currentUser.role === 'asmen';
    },

    isManajer() {
        if (sessionStorage.getItem('adminSwitchMode') === 'true') {
            return this.currentUser && this.currentUser.employeeRole === 'manajer';
        }
        return this.currentUser && this.currentUser.role === 'manajer';
    },

    isDirektur() {
        if (sessionStorage.getItem('adminSwitchMode') === 'true') {
            return this.currentUser && this.currentUser.employeeRole === 'direktur';
        }
        return this.currentUser && this.currentUser.role === 'direktur';
    },

    // Admin, Manager, Asmen, Manajer, atau Direktur - semua bisa approve
    // Izin/Cuti (tahap berbeda-beda sesuai role masing-masing)
    isApprover() {
        return this.isAdmin() || this.isManager() || this.isAsmen() || this.isManajer() || this.isDirektur();
    },

    getCurrentUser() {
        return this.currentUser;
    },

    // ================= Login Sidik Jari (WebAuthn) — TAMBAHAN =================
    // Fitur tambahan, TIDAK mengganti login username/password yang sudah
    // ada. Sidik jari/Face Unlock HP cuma dipakai untuk membuka kunci
    // kredensial yang sudah tersimpan di HP ini; setelah verifikasi sukses,
    // login tetap lewat api.login() seperti biasa (backend Auth.gs tidak
    // perlu diubah sama sekali).
    //
    // Catatan keamanan: username & password disimpan di localStorage HP
    // ini (level keamanan yang sama dengan data sesi yang sudah disimpan
    // app ini sekarang) supaya bisa dipakai ulang otomatis setelah sidik
    // jari terverifikasi. Sebaiknya cuma diaktifkan di HP pribadi yang
    // memang sudah dikunci PIN/sidik jari oleh pemiliknya, bukan HP
    // bersama/kantor.
    BIOMETRIC_KEY: 'biometricLogin',
    BIOMETRIC_DISMISS_KEY: 'biometricPromptDismissed',

    // Setelah verifikasi sidik jari GAGAL/dibatalkan sebanyak ini secara
    // berturut-turut, tombol sidik jari disembunyikan supaya user
    // diarahkan login pakai username & password saja. Reset otomatis
    // begitu halaman dimuat ulang atau setelah verifikasi berhasil.
    BIOMETRIC_MAX_FAILS: 2,
    _biometricFailCount: 0,

    async _isBiometricAvailable() {
        return !!(window.PublicKeyCredential &&
            PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable &&
            await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
    },

    _bufToBase64(buf) {
        return btoa(String.fromCharCode(...new Uint8Array(buf)));
    },
    _base64ToBuf(base64) {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes.buffer;
    },

    // Tebak label perangkat dari User-Agent, buat ditampilkan di daftar
    // "Sidik Jari Terdaftar" di Edit Profil (mis. "Chrome di Android").
    _deviceLabel() {
        const ua = navigator.userAgent || '';
        let os = 'Perangkat';
        if (/android/i.test(ua)) os = 'Android';
        else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
        else if (/windows/i.test(ua)) os = 'Windows';
        else if (/mac os/i.test(ua)) os = 'Mac';
        let browser = 'Browser';
        if (/edg\//i.test(ua)) browser = 'Edge';
        else if (/chrome/i.test(ua)) browser = 'Chrome';
        else if (/firefox/i.test(ua)) browser = 'Firefox';
        else if (/safari/i.test(ua)) browser = 'Safari';
        return `${browser} di ${os}`;
    },

    // Dipanggil sekali dari init() - munculkan tombol "Masuk dengan Sidik
    // Jari" di layar login KALAU perangkat ini sudah pernah setup
    // sebelumnya dan masih mendukung platform authenticator.
    async _setupBiometricLogin() {
        const btn = document.getElementById('btn-biometric-login');
        if (!btn) return;
        const saved = storage.get(this.BIOMETRIC_KEY);
        const available = await this._isBiometricAvailable();
        if (saved && saved.credentialId && available) {
            btn.style.display = 'flex';
            btn.addEventListener('click', () => this.loginWithBiometric());
        }
    },

    // Dipanggil dari handleLogin() setelah login sukses, KHUSUS kalau
    // password akun ini masih persis nilai default ('1234' - lihat
    // mustChangePassword di Auth.gs). Beda dengan
    // _maybeOfferBiometricEnrollment() di atas: TIDAK ADA status "sudah
    // pernah ditolak" yang disimpan di HP - modal ini akan muncul lagi di
    // setiap login SELAMA password masih default, dan berhenti muncul
    // sama sekali begitu password sudah diganti (server yang menentukan
    // lewat mustChangePassword, dicek ulang tiap login - bukan status
    // lokal per-HP).
    _maybeOfferPasswordChange() {
        const modal = document.getElementById('modal-change-password-required');
        if (modal) modal.style.display = 'flex';
    },

    dismissChangePasswordPrompt() {
        const modal = document.getElementById('modal-change-password-required');
        if (modal) modal.style.display = 'none';
        // Sengaja TIDAK menyimpan status apa pun di sini (lihat komentar di
        // _maybeOfferPasswordChange di atas) - "Nanti Saja" cuma menutup
        // modal untuk sesi login ini saja.
    },

    // Tombol "Ganti Sekarang" - arahkan ke Edit Profil > tab Akun, tempat
    // form ganti password (#pf-password) sudah ada.
    goChangePasswordNow() {
        const modal = document.getElementById('modal-change-password-required');
        if (modal) modal.style.display = 'none';
        router.navigate('profile');
        // profileManager.init() (dipicu oleh router.navigate di atas) selalu
        // membuka tab "profil" duluan sebagai default - setTimeout(0) di
        // sini memastikan switchTab('akun') dijalankan SESUDAH itu, bukan
        // ketiban lagi olehnya.
        setTimeout(() => {
            if (window.profileManager && profileManager.switchTab) profileManager.switchTab('akun');
        }, 0);
    },

    // Dipanggil dari handleLogin() setelah login username/password sukses -
    // tawarkan aktifkan sidik jari kalau perangkat mendukung & belum
    // pernah diaktifkan/ditolak sebelumnya di HP ini.
    async _maybeOfferBiometricEnrollment(username, password) {
        if (storage.get(this.BIOMETRIC_KEY) || storage.get(this.BIOMETRIC_DISMISS_KEY)) return;
        if (!(await this._isBiometricAvailable())) return;
        this._pendingBiometricCreds = { username, password };
        const modal = document.getElementById('modal-biometric-enable');
        if (modal) modal.style.display = 'flex';
    },

    declineBiometricPrompt() {
        const modal = document.getElementById('modal-biometric-enable');
        if (modal) modal.style.display = 'none';
        storage.set(this.BIOMETRIC_DISMISS_KEY, true);
        this._pendingBiometricCreds = null;
    },

    // User tap "Aktifkan" di modal - daftarkan sidik jari/Face Unlock
    // perangkat ini lewat WebAuthn (platform authenticator).
    async confirmEnableBiometric() {
        const modal = document.getElementById('modal-biometric-enable');
        if (modal) modal.style.display = 'none';
        const creds = this._pendingBiometricCreds;
        this._pendingBiometricCreds = null;
        if (!creds) return;
        await this._createBiometricCredentialAndSave(creds.username, creds.password);
    },

    // Inti pendaftaran sidik jari - dipakai baik oleh modal ajakan setelah
    // login, maupun oleh toggle "Aktifkan Login Sidik Jari" di menu Edit
    // Profil > Akun. Setelah kredensial WebAuthn dibuat di perangkat ini,
    // didaftarkan juga ke server (sheet Users/Employees, kolom
    // biometricDevices) supaya muncul di "Daftar Sidik Jari Terdaftar" dan
    // bisa dihapus dari jarak jauh.
    async _createBiometricCredentialAndSave(username, password) {
        this._bioBusy('Menunggu sidik jari / Face Unlock...', 'Ikuti petunjuk di layar perangkat Anda');
        try {
            const credential = await navigator.credentials.create({
                publicKey: {
                    challenge: crypto.getRandomValues(new Uint8Array(32)),
                    rp: { name: 'Portal Karyawan TAA', id: location.hostname },
                    user: {
                        id: crypto.getRandomValues(new Uint8Array(16)),
                        name: username,
                        displayName: username
                    },
                    pubKeyCredParams: [
                        { type: 'public-key', alg: -7 },
                        { type: 'public-key', alg: -257 }
                    ],
                    authenticatorSelection: {
                        authenticatorAttachment: 'platform',
                        userVerification: 'required',
                        residentKey: 'preferred'
                    },
                    timeout: 60000,
                    attestation: 'none'
                }
            });
            if (!credential) throw new Error('Pendaftaran dibatalkan');

            const credentialId = this._bufToBase64(credential.rawId);
            let deviceId = null;

            if (this.currentUser && this.currentUser.id) {
                try {
                    const reg = await api.registerBiometricDevice(
                        this.currentUser.id, this.currentUser.role,
                        this._deviceLabel(), credentialId
                    );
                    if (reg.success && Array.isArray(reg.data)) {
                        const entry = reg.data.find(d => d.credentialId === credentialId);
                        deviceId = entry ? entry.id : null;
                    }
                } catch (e) {
                    console.error('Gagal mendaftarkan perangkat sidik jari ke server:', e);
                }
            }

            storage.set(this.BIOMETRIC_KEY, {
                credentialId, username, password, deviceId,
                // userId & role disimpan supaya loginWithBiometric() bisa
                // cek ulang ke server apakah perangkat ini masih terdaftar
                // (lihat isBiometricDeviceRegistered) - relevan kalau
                // batas jumlah perangkat (1 karyawan / 2 admin) membuat
                // perangkat ini tergusur oleh pendaftaran baru di HP lain.
                userId: this.currentUser ? this.currentUser.id : null,
                role: this.currentUser ? this.currentUser.role : null
            });

            const btn = document.getElementById('btn-biometric-login');
            if (btn) {
                btn.style.display = 'flex';
                btn.addEventListener('click', () => this.loginWithBiometric());
            }
            this._biometricFailCount = 0;

            const toggle = document.getElementById('pf-biometric-toggle');
            if (toggle) toggle.checked = true;
            this._bioBusy('Menyimpan...', 'Hampir selesai');
            await this.renderBiometricSettings();

            toast.success('Login sidik jari berhasil diaktifkan di perangkat ini');
            return true;
        } catch (error) {
            console.error('Gagal mendaftarkan sidik jari:', error);
            toast.error('Gagal mengaktifkan sidik jari. Login manual tetap bisa dipakai.');
            this.renderBiometricSettings();
            return false;
        }
    },

    // Tombol "Masuk dengan Sidik Jari" di layar login.
    async loginWithBiometric() {
        const saved = storage.get(this.BIOMETRIC_KEY);
        if (!saved || !saved.credentialId) {
            toast.error('Sidik jari belum diaktifkan di perangkat ini');
            return;
        }
        const btn = document.getElementById('btn-biometric-login');
        if (btn) btn.classList.add('loading');

        // --- Tahap 1: verifikasi sidik jari (WebAuthn) ---
        let assertion;
        try {
            assertion = await navigator.credentials.get({
                publicKey: {
                    challenge: crypto.getRandomValues(new Uint8Array(32)),
                    rpId: location.hostname,
                    allowCredentials: [{
                        id: this._base64ToBuf(saved.credentialId),
                        type: 'public-key',
                        transports: ['internal']
                    }],
                    userVerification: 'required',
                    timeout: 60000
                }
            });
            if (!assertion) throw new Error('Verifikasi dibatalkan');
        } catch (error) {
            console.error('Biometric verification error:', error);
            if (btn) btn.classList.remove('loading');

            // Sidik jari gagal/dibatalkan - hitung sebagai 1x gagal. Kalau
            // sudah 2x berturut-turut, arahkan ke login username & password.
            this._biometricFailCount++;
            if (this._biometricFailCount >= this.BIOMETRIC_MAX_FAILS) {
                this._lockBiometricToPasswordOnly();
            } else {
                toast.error(`Verifikasi sidik jari gagal atau dibatalkan (percobaan ${this._biometricFailCount}/${this.BIOMETRIC_MAX_FAILS})`);
            }
            return;
        }

        // Verifikasi sidik jari sukses - reset penghitung gagal.
        this._biometricFailCount = 0;

        // --- Tahap 1b: pastikan perangkat ini MASIH terdaftar di server.
        // Kalau batas jumlah perangkat (1 karyawan / 2 admin) membuat
        // perangkat ini tergusur oleh pendaftaran baru di HP lain, atau
        // dihapus manual dari Edit Profil, tolak login sidik jari di sini
        // meski verifikasi WebAuthn di HP ini sendiri sukses.
        if (saved.userId && saved.role) {
            try {
                const check = await api.isBiometricDeviceRegistered(saved.userId, saved.role, saved.credentialId);
                if (check.success && check.data && !check.data.registered) {
                    storage.remove(this.BIOMETRIC_KEY);
                    if (btn) {
                        btn.classList.remove('loading');
                        btn.style.display = 'none';
                    }
                    toast.error('Login sidik jari di perangkat ini sudah tidak aktif. Silakan login manual atau aktifkan ulang lewat Edit Profil.');
                    return;
                }
            } catch (e) {
                console.error('Gagal memeriksa status perangkat sidik jari:', e);
                // Kalau pengecekan gagal (mis. jaringan bermasalah), tetap
                // lanjutkan ke login manual seperti biasa - jangan blokir
                // user cuma karena pengecekan tambahan ini gagal.
            }
        }

        // --- Tahap 2: lanjutkan login normal pakai username & password
        // yang tersimpan (proses sama persis dengan handleLogin(), termasuk
        // sessionToken 1-perangkat). Kegagalan di tahap ini BUKAN kegagalan
        // sidik jari (mis. password sudah diganti), jadi tidak dihitung ke
        // BIOMETRIC_MAX_FAILS.
        try {
            const result = await api.login(saved.username, saved.password, saved.credentialId);
            if (!result.success || !result.data) {
                // PERBAIKAN (28 September 2026): SEBELUMNYA kredensial sidik
                // jari di HP ini DIHAPUS untuk kegagalan APA PUN dari
                // api.login() - termasuk kegagalan sementara yang bukan
                // salah akunnya (server Apps Script sedang penuh/timeout,
                // koneksi putus, respons error non-JSON). Akibatnya satu
                // kali server lambat saja sudah membuat sidik jari
                // "hilang" dari HP (toggle di Edit Profil mati, tombol
                // sidik jari tidak muncul lagi), padahal di server daftar
                // perangkatnya masih ada. Sekarang kredensial HANYA dihapus
                // kalau server benar-benar menjawab bahwa username/password
                // tersimpan itu salah; untuk kegagalan sementara, kredensial
                // dipertahankan dan user cukup mencoba lagi.
                const errText = String(result.error || '');
                const credentialRejected = /password salah|username tidak ditemukan|harus diisi/i.test(errText);
                if (credentialRejected) {
                    toast.error(errText || 'Login gagal, silakan login manual');
                    // Kredensial tersimpan sudah tidak valid - hapus supaya
                    // tidak terus gagal.
                    storage.remove(this.BIOMETRIC_KEY);
                    if (btn) btn.style.display = 'none';
                } else {
                    toast.error(result.userMessage || 'Server sedang sibuk atau tidak terjangkau. Sidik jari Anda tetap tersimpan, silakan coba lagi.');
                }
                return;
            }

            const user = {
                id: result.data.id,
                employeeId: result.data.employeeId || null,
                username: result.data.username,
                name: result.data.name,
                role: result.data.role,
                employeeRole: result.data.employeeRole || '',
                department: result.data.department || '',
                position: result.data.position || '',
                shift: result.data.shift || '',
                avatar: result.data.avatar || '',
                nik: result.data.nik || '',
                jabatan: result.data.jabatan || '',
                unitKerja: result.data.unitKerja || '',
                unitWilayah: result.data.unitWilayah || '',
                bagian: result.data.bagian || '',
                pangkat: result.data.pangkat || '',
                golongan: result.data.golongan || '',
                sessionToken: result.data.sessionToken || '',
                operatorScheduleUnit: result.data.operatorScheduleUnit || '',
                sharedAdminMenus: result.data.sharedAdminMenus || '',
                statusKaryawan: String(result.data.statusKaryawan || '').toUpperCase(),
                // TAMBAHAN: sama seperti handleLogin() - lihat mustChangePassword
                // di Auth.gs.
                mustChangePassword: !!result.data.mustChangePassword,
                loginTime: new Date().toISOString(),
                expiresAt: Date.now() + this.SESSION_DURATION_MS
            };

            this.currentUser = user;
            storage.set('session', user);
            storage.remove('lastHiddenAt');
            this.updateUserUI();
            this.showApp();
            this.startSessionWatcher();
            toast.success(`Selamat datang, ${user.name}!`);
            // TAMBAHAN: sama seperti handleLogin() - kalau login lewat sidik
            // jari ini kebetulan pakai akun yang password-nya masih default
            // (mis. sengaja belum diganti walau sudah aktifkan sidik jari),
            // tetap diingatkan.
            if (user.mustChangePassword) this._maybeOfferPasswordChange();
        } catch (error) {
            console.error('Login error setelah verifikasi sidik jari:', error);
            toast.error('Terjadi kesalahan saat login');
        } finally {
            if (btn) btn.classList.remove('loading');
        }
    },

    // Dipanggil setelah verifikasi sidik jari gagal 2x berturut-turut -
    // sembunyikan tombol sidik jari (kredensial TIDAK dihapus, cuma
    // disembunyikan sesi ini) dan arahkan fokus ke form username/password.
    _lockBiometricToPasswordOnly() {
        const btn = document.getElementById('btn-biometric-login');
        if (btn) btn.style.display = 'none';
        this._biometricFailCount = 0;
        toast.show(
            'Verifikasi sidik jari gagal 2 kali. Silakan login dengan username & password.',
            'warning', 'Sidik Jari Gagal', 6000
        );
        const usernameInput = document.getElementById('login-email');
        if (usernameInput) usernameInput.focus();
    },

    // ===== Menu "Login Sidik Jari" di Edit Profil > tab Akun =====

    // Dipanggil profileManager.switchTab('akun') tiap kali tab Akun dibuka -
    // set posisi toggle & muat ulang daftar perangkat dari server.
    // Kotak status "sedang diproses" di daftar sidik jari (loading).
    _bioBusy(judul, sub) {
        const el = document.getElementById('pf-biometric-device-list');
        if (!el) return;
        el.innerHTML = `<div class="sec-busy"><span class="sec-spin"></span><div><b>${judul}</b>${sub ? '<small>' + sub + '</small>' : ''}</div></div>`;
    },

    async renderBiometricSettings() {
        const toggle = document.getElementById('pf-biometric-toggle');
        const listEl = document.getElementById('pf-biometric-device-list');
        if (!toggle && !listEl) return;

        const saved = storage.get(this.BIOMETRIC_KEY);
        if (toggle) toggle.checked = !!(saved && saved.credentialId);

        if (!listEl || !this.currentUser || !this.currentUser.id) return;
        listEl.innerHTML = '<div class="sec-skel"></div>';

        try {
            const result = await api.getBiometricDevices(this.currentUser.id, this.currentUser.role);
            const devices = (result.success && Array.isArray(result.data)) ? result.data : [];

            if (devices.length === 0) {
                // Sebelumnya cuma teks pasif ("Belum ada perangkat...") -
                // sekarang langsung kasih jalan pendaftaran di sini juga
                // (bukan cuma lewat toggle "Aktifkan Login Sidik Jari" di
                // atasnya, atau nunggu ditawari lewat modal di halaman
                // login), supaya user yang belum punya sidik jari terdaftar
                // bisa langsung daftar dari sini.
                listEl.innerHTML = `
                    <div class="sec-empty">
                        <div class="sec-ic"><i class="fas fa-fingerprint"></i></div>
                        <p>Anda belum mendaftarkan sidik jari di perangkat ini.</p>
                        <button type="button" class="sec-btn" onclick="auth.startBiometricEnrollmentFromList()">
                            <i class="fas fa-fingerprint"></i> Daftarkan Sidik Jari Sekarang
                        </button>
                    </div>`;
                return;
            }

            listEl.innerHTML = devices.map(d => {
                const tanggal = d.createdAt
                    ? new Date(d.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
                    : '';
                return `
                    <div class="sec-card" data-device="${d.id}">
                        <div class="sec-left">
                            <div class="sec-ic"><i class="fas fa-fingerprint"></i></div>
                            <div>
                                <div class="sec-t">${d.label || 'Perangkat tidak dikenal'}</div>
                                <div class="sec-s">Didaftarkan ${tanggal}</div>
                            </div>
                        </div>
                        <button type="button" class="sec-link" onclick="auth.removeBiometricDeviceById('${d.id}', this)">
                            <i class="fas fa-trash-alt"></i> Hapus
                        </button>
                    </div>
                `;
            }).join('');
        } catch (error) {
            console.error('Gagal memuat daftar sidik jari:', error);
            listEl.innerHTML = '<div class="sec-err"><i class="fas fa-exclamation-circle"></i> Gagal memuat daftar perangkat. <button type="button" class="sec-link" onclick="auth.renderBiometricSettings()"><i class="fas fa-redo"></i> Coba lagi</button></div>';
        }
    },

    // Handler onchange toggle "Aktifkan Login Sidik Jari" di Edit Profil.
    toggleBiometricSetting(checkboxEl) {
        const saved = storage.get(this.BIOMETRIC_KEY);
        if (checkboxEl.checked) {
            if (saved && saved.credentialId) return; // sudah aktif
            // Batalkan centang dulu sampai password dikonfirmasi & WebAuthn
            // berhasil didaftarkan.
            checkboxEl.checked = false;
            this.startBiometricEnrollmentFromList();
        } else {
            this.disableBiometricLogin();
        }
    },

    // Buka modal konfirmasi password untuk mulai mendaftarkan sidik jari -
    // dipakai bareng oleh toggle "Aktifkan Login Sidik Jari" DAN tombol
    // "Daftarkan Sidik Jari Sekarang" di state kosong daftar sidik jari
    // (lihat renderBiometricSettings()), supaya user yang belum sempat
    // notice togglenya tetap bisa langsung daftar dari sana.
    startBiometricEnrollmentFromList() {
        const modal = document.getElementById('modal-biometric-confirm-password');
        const input = document.getElementById('pf-biometric-confirm-password-input');
        if (input) input.value = '';
        if (modal) modal.style.display = 'flex';
    },

    cancelBiometricPasswordConfirm() {
        const modal = document.getElementById('modal-biometric-confirm-password');
        if (modal) modal.style.display = 'none';
    },

    // User memasukkan password di modal konfirmasi sebelum sidik jari
    // diaktifkan lewat menu Edit Profil (dicek ulang ke server lewat
    // verifyPasswordOnly - TIDAK memakai endpoint login supaya sessionToken
    // "1 perangkat saja" milik sesi yang sedang aktif tidak ikut berubah).
    async submitBiometricPasswordConfirm() {
        const input = document.getElementById('pf-biometric-confirm-password-input');
        const password = input ? input.value : '';
        if (!password) {
            toast.error('Password harus diisi');
            return;
        }
        const modal = document.getElementById('modal-biometric-confirm-password');
        if (modal) modal.style.display = 'none';

        if (!this.currentUser || !this.currentUser.id) return;

        this._bioBusy('Memverifikasi password...', 'Mohon tunggu sebentar');
        let check;
        try {
            check = await api.verifyPassword(this.currentUser.id, this.currentUser.role, password);
        } catch (e) {
            check = { success: false, error: 'Gagal memverifikasi password' };
        }
        if (!check.success) {
            toast.error(check.error || 'Password salah, login sidik jari tidak diaktifkan');
            this.renderBiometricSettings();
            return;
        }

        await this._createBiometricCredentialAndSave(this.currentUser.username, password);
    },

    // Matikan login sidik jari di perangkat ini - dipanggil dari toggle di
    // Edit Profil ATAU dari tombol "Hapus" pada perangkat ini sendiri di
    // daftar sidik jari.
    async disableBiometricLogin() {
        const saved = storage.get(this.BIOMETRIC_KEY);
        storage.remove(this.BIOMETRIC_KEY);
        storage.remove(this.BIOMETRIC_DISMISS_KEY);
        this._bioBusy('Menonaktifkan login sidik jari...', 'Mohon tunggu sebentar');

        const btn = document.getElementById('btn-biometric-login');
        if (btn) btn.style.display = 'none';
        const toggle = document.getElementById('pf-biometric-toggle');
        if (toggle) toggle.checked = false;

        if (saved && saved.deviceId && this.currentUser && this.currentUser.id) {
            try {
                await api.removeBiometricDevice(this.currentUser.id, this.currentUser.role, saved.deviceId);
            } catch (e) {
                console.error('Gagal menghapus perangkat sidik jari di server:', e);
            }
        }

        this.renderBiometricSettings();
        toast.info('Login sidik jari dinonaktifkan di perangkat ini');
    },

    // Tombol "Hapus" per baris di daftar sidik jari (Edit Profil). Bisa
    // menghapus perangkat MANA SAJA yang terdaftar - kalau kebetulan yang
    // dihapus adalah perangkat yang sedang dipakai sekarang, kredensial
    // lokalnya ikut dibersihkan juga.
    async removeBiometricDeviceById(deviceId, btnEl) {
        if (!this.currentUser || !this.currentUser.id) return;
        const card = btnEl && btnEl.closest ? btnEl.closest('.sec-card') : null;
        if (btnEl) {
            btnEl.classList.add('is-loading');
            btnEl.innerHTML = '<span class="sec-spin" style="width:12px;height:12px;border-width:2px"></span> Menghapus...';
        }
        if (card) card.classList.add('is-busy');
        try {
            const result = await api.removeBiometricDevice(this.currentUser.id, this.currentUser.role, deviceId);
            if (!result.success) {
                toast.error(result.error || 'Gagal menghapus perangkat');
                this.renderBiometricSettings();
                return;
            }

            const saved = storage.get(this.BIOMETRIC_KEY);
            if (saved && saved.deviceId === deviceId) {
                storage.remove(this.BIOMETRIC_KEY);
                const btn = document.getElementById('btn-biometric-login');
                if (btn) btn.style.display = 'none';
                const toggle = document.getElementById('pf-biometric-toggle');
                if (toggle) toggle.checked = false;
            }

            toast.success('Perangkat sidik jari dihapus');
            this.renderBiometricSettings();
        } catch (error) {
            console.error('Gagal menghapus perangkat sidik jari:', error);
            toast.error('Gagal menghapus perangkat');
            this.renderBiometricSettings();
        }
    }
};

// Initialize auth on DOM ready
document.addEventListener('DOMContentLoaded', () => {
    // Modal sidik jari dipindah ke <body> supaya selalu tampil paling atas
    // (tidak terjebak di bawah halaman/modal lain).
    ['modal-biometric-enable', 'modal-biometric-confirm-password'].forEach(id => {
        const el = document.getElementById(id);
        if (el && el.parentNode !== document.body) document.body.appendChild(el);
    });
    auth.init();
});

// Expose to global
window.auth = auth;

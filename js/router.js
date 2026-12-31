/**
 * Portal Karyawan - Router
 * Simple SPA Router for vanilla JS
 */

const router = {
    currentPage: 'dashboard',
    routes: ['dashboard', 'absensi', 'face-recognition', 'izin', 'jurnal', 'cuti', 
         'approval-asmen', 'approval-manajer', 'approval-direktur', 'profile',
         'admin-dashboard', 'employees', 'karyawan', 'attendance-reports', 'jurnal-reports', 
         'leave-reports', 'out-of-radius-reports', 'surat-tugas-approval', 'shift-schedule', 'jadwal-jaga-operator', 'settings', 'dp3', 'mutasi', 'tukin', 'master-gaji', 'slip-gaji', 'permintaan-barang', 'telaah-staf', 'kgb', 'tukar-jadwal', 'jadwal-jaga-manajer', 'lembur', 'kontrak'],
    
    init() {
        // Handle navigation clicks
        document.querySelectorAll('.nav-item').forEach(item => {
            // Menu eksternal (mis. "Permintaan Barang" yang buka tab baru) tidak
            // ikut ditangani router SPA - biarkan link-nya bekerja apa adanya.
            if (item.dataset.external) return;

            item.addEventListener('click', (e) => {
                e.preventDefault();
                const page = item.dataset.page;
                if (page) {
                    this.navigate(page);
                }
            });
        });
        
        // Handle browser back/forward
        window.addEventListener('popstate', (e) => {
            if (e.state && e.state.page) {
                this.showPage(e.state.page, false);
            }
        });
        
        // Check for stored current page
        const storedPage = storage.get('currentPage');
        if (storedPage && this.routes.includes(storedPage)) {
            this.showPage(storedPage, false);
        } else {
            // Belum pernah ada halaman tersimpan (mis. sesi pertama kali) -
            // default ke dashboard sesuai role, biar tidak blank.
            const session = storage.get('session');
            const isAdmin = session && session.role === 'admin';
            this.showPage(isAdmin ? 'admin-dashboard' : 'dashboard', false);
        }
    },
    
    navigate(page) {
        if (!this.routes.includes(page)) return;
        // [TAMBAHAN] Pensiunan: hanya Dashboard & Edit Profil.
        if (typeof auth !== 'undefined' && auth.isPensiun && auth.isPensiun() && !auth.PENSIUN_PAGES.includes(page)) {
            if (typeof toast !== 'undefined') toast.show('Karyawan pensiun hanya dapat mengakses Dashboard dan Edit Profil.', 'warning', 'Akses Dibatasi', 4000);
            page = 'dashboard';
        }
        
        this.showPage(page, true);
        storage.set('currentPage', page);
    },
    
    showPage(page, pushState = true) {
        if (typeof auth !== 'undefined' && auth.isPensiun && auth.isPensiun() && !auth.PENSIUN_PAGES.includes(page)) page = 'dashboard';
        const previousPage = this.currentPage;
        this.currentPage = page;

        // Pastikan kamera selalu dimatikan begitu meninggalkan halaman
        // Face Recognition ke menu manapun - sebelumnya kamera bisa tetap
        // menyala di background kalau user pindah halaman di tengah proses
        // verifikasi (belum sempat capturePhoto() memanggil stopCamera()).
        if (previousPage === 'face-recognition' && page !== 'face-recognition') {
            if (window.faceRecognition && typeof faceRecognition.stopCamera === 'function') {
                faceRecognition.stopCamera();
            }
        }
        
        // Update page title
        const titles = {
            dashboard: 'Dashboard',
            absensi: 'Absensi',
            izin: 'Izin / Sakit',
            karyawan: 'Data Karyawan',
            jurnal: 'Jurnal Kerja',
            cuti: 'Pengajuan Cuti',
            'approval-asmen': 'Approval Asmen',
            'approval-manajer': 'Approval Manajer',
            'approval-direktur': 'Approval Direktur',
            'admin-dashboard': 'Dashboard Admin',
            employees: 'Data Karyawan',
            'attendance-reports': 'Rekap Absensi',
            'jurnal-reports': 'Rekap Jurnal Kerja',
            'leave-reports': 'Rekap Cuti & Izin',
            'out-of-radius-reports': 'Out of Radius',
            'surat-tugas-approval': 'Approval Surat Tugas',
            'shift-schedule': 'Jadwal Shift',
            'jadwal-jaga-operator': 'Jadwal Jaga Operator',
            settings: 'Settings',
            dp3: 'DP3',
            mutasi: 'Mutasi',
            'tukin': 'Tukin',
            'master-gaji': 'Gaji',
            'slip-gaji': 'Slip Gaji',
            'permintaan-barang': 'Permintaan Barang',
            'telaah-staf': 'Telaahan Staf',
            'kgb': 'KGB dan Pangkat',
            'tukar-jadwal': 'Jadwal Jaga',
            lembur: 'Surat Lembur',
            kontrak: 'Kontrak',
            'jadwal-jaga-manajer': 'Jadwal Jaga Operator',
            profile: 'Edit Profil'
        };
        
        const company = storage.get('company', { name: 'Portal Karyawan' });
        document.title = `${titles[page] || 'Portal Karyawan'} - ${company.name}`;
        
        // Update sidebar active state
        document.querySelectorAll('.nav-item').forEach(item => {
            item.classList.remove('active');
            if (item.dataset.page === page) {
                item.classList.add('active');
            }
        });
        
        // Show/hide pages
        document.querySelectorAll('.page').forEach(p => {
            p.classList.remove('active');
        });
        
        const targetPage = document.getElementById(`page-${page}`);
        if (targetPage) {
            targetPage.classList.add('active');
        }
        
        // Update page title in header
        const pageTitle = document.getElementById('page-title');
        if (pageTitle) {
            pageTitle.textContent = titles[page];
        }
        
        // Push state for browser history
        if (pushState) {
            history.pushState({ page }, titles[page], `#${page}`);
        }
        
        // Trigger page-specific init functions
        this.triggerPageInit(page);

        // Pemulihan khusus untuk halaman face-recognition kalau dicapai
        // LEWAT TOMBOL BACK/FORWARD BROWSER (pushState=false, bukan lewat
        // klik tombol Clock In/Istirahat dkk di Absensi yang selalu lewat
        // navigate() -> pushState=true). Di jalur ini TIDAK ADA panggilan
        // faceRecognition.init() lain yang menyusul, jadi aman dipicu di
        // sini tanpa risiko bentrok/dobel seperti kalau ditaruh di
        // triggerPageInit() (lihat catatan di sana). Kamera lama sudah
        // dimatikan stopCamera() saat sebelumnya ditinggal pindah halaman -
        // tanpa ini videonya tetap hitam sampai user klik tombol lagi dari
        // Absensi.
        if (!pushState && page === 'face-recognition'
            && window.faceRecognition && faceRecognition.currentAction
            && !faceRecognition.stream && !faceRecognition.photoCaptured) {
            faceRecognition.init(faceRecognition.currentAction);
        }

        // Scroll to top
        document.querySelector('.page-content').scrollTop = 0;
    },
    
    triggerPageInit(page) {
        // Call init function for each page if exists
        switch(page) {
            case 'dashboard':
                if (window.initDashboard) window.initDashboard();
                break;
            case 'absensi':
                if (window.initAbsensi) window.initAbsensi();
                break;
            case 'face-recognition':
                // Kamera di halaman ini SENGAJA tidak dinyalakan di sini -
                // absensi.js yang memanggil faceRecognition.init(action)
                // langsung setiap kali tombol Clock In/Istirahat dkk diklik.
                // Kalau kode reinit ditaruh di sini, dia ikut jalan SETIAP
                // kali (termasuk navigasi normal lewat tombol tsb), bentrok
                // dengan panggilan init() dari absensi.js yang menyusul
                // ~100ms kemudian - 2 init() nyaris bersamaan bikin video
                // malah gagal dapat stream (hitam). Pemulihan utk kasus
                // "kembali lewat tombol Back browser" ditangani terpisah,
                // cuma di jalur popstate - lihat showPage().
                break;
            case 'izin':
                if (window.initIzin) window.initIzin();
                break;
            case 'jurnal':
                if (window.initJurnal) window.initJurnal();
                break;
            case 'cuti':
                if (window.initCuti) window.initCuti();
                break;
            case 'approval-asmen':
                if (window.izin) izin.initApprovalPage('asmen');
                if (window.cuti) cuti.initApprovalPage('asmen');
                if (window.outOfRadius) outOfRadius.initApprovalPage('asmen');
                break;
            case 'approval-manajer':
                if (window.izin) izin.initApprovalPage('manajer');
                if (window.cuti) cuti.initApprovalPage('manajer');
                if (window.outOfRadius) outOfRadius.initApprovalPage('manajer');
                break;
            case 'approval-direktur':
                if (window.izin) izin.initApprovalPage('direktur');
                if (window.cuti) cuti.initApprovalPage('direktur');
                if (window.outOfRadius) outOfRadius.initApprovalPage('direktur');
                break;
            case 'profile':
                if (window.initProfile) window.initProfile();
                break;
            case 'admin-dashboard':
                if (window.initAdminDashboard) window.initAdminDashboard();
                break;
            case 'employees':
                if (window.initEmployees) window.initEmployees();
                break;
            case 'karyawan':
                if (window.initKaryawan) window.initKaryawan();
                break;
            case 'attendance-reports':
                if (window.initAttendanceReports) window.initAttendanceReports();
                break;
            case 'jurnal-reports':
                if (window.initJurnalReports) window.initJurnalReports();
                break;
            case 'leave-reports':
                if (window.initLeaveReports) window.initLeaveReports();
                break;
            case 'out-of-radius-reports':
                if (window.initOutOfRadiusReports) window.initOutOfRadiusReports();
                break;
            case 'surat-tugas-approval':
                if (window.initSuratTugasApproval) window.initSuratTugasApproval();
                break;
            case 'shift-schedule':
                if (window.initShiftSchedule) window.initShiftSchedule();
                break;
            case 'jadwal-jaga-operator':
                if (window.initJadwalJagaOperator) window.initJadwalJagaOperator();
                break;
            case 'settings':
                if (window.initSettings) window.initSettings();
                break;
            case 'dp3':
                if (window.initDp3) window.initDp3();
                break;
            case 'mutasi':
                if (window.initMutasi) window.initMutasi();
                break;
            case 'master-gaji':
                if (window.masterGaji) masterGaji.init();
                break;
            case 'tukin':
                if (window.tukin) tukin.init();
                break;
            case 'slip-gaji':
                if (window.initSlipGaji) window.initSlipGaji();
                break;
            case 'permintaan-barang':
                if (window.initPermintaanBarang) window.initPermintaanBarang();
                break;
            case 'telaah-staf':
                if (window.initTelaahStaf) window.initTelaahStaf();
                break;
            case 'kgb':
                if (window.initKgb) window.initKgb();
                break;
            case 'lembur':
                if (window.initLembur) window.initLembur();
                break;
            case 'kontrak':
                if (window.initKontrak) window.initKontrak();
                break;
            case 'tukar-jadwal':
                if (window.initTukarJadwal) window.initTukarJadwal();
                break;
            case 'jadwal-jaga-manajer':
                if (window.initJadwalJagaManajer) window.initJadwalJagaManajer();
                break;
        }
        
        // Update mobile bottom nav
        if (window.mobile) {
            window.mobile.updateBottomNav(page);
        }
    }
};

// Initialize router on DOM ready
document.addEventListener('DOMContentLoaded', () => {
    router.init();
});

// Expose to global
window.router = router;

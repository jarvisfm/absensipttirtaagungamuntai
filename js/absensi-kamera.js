/* Buka kamera otomatis saat sesi absen sudah bisa diisi. Memakai tombol yang sudah ada,
   jadi semua aturan (jam buka, kunci Siang 2, sesi lewat) tetap berlaku. */
(() => {
    // Hapus salah satu bila sesi itu tidak mau dibuka otomatis.
    const SESI = [
        ['clockIn', 'btn-clock-in'], ['breakStart', 'btn-break'],
        ['breakEnd', 'btn-after-break'], ['clockOut', 'btn-clock-out']
    ];
    // Kamera dibuka otomatis SEKALI tiap kali user masuk ke menu Absensi. Kalau ditutup (✕),
    // tidak dibuka lagi selama user masih di Absensi; begitu pindah menu lalu kembali,
    // kamera muncul lagi - terus begitu sampai sesinya terisi.
    let sudahKunjungan = false;
    let statusBuka, siapSejak = 0, tombolTerakhir = null, batasAnimasi = 0;
    // Kamera hanya boleh terbuka sendiri kalau user MEMANG sedang membuka menu Absensi.
    // Perpindahan ke Absensi yang dipicu proses simpan di latar belakang (setelah absen,
    // atau saat absen gagal) tidak dihitung, supaya user yang sudah pindah menu tidak
    // ditarik balik lalu dihadapkan dengan kamera.
    const JEDA_MASUK = 1500;    // user harus sudah diam di Absensi selama ini
    const JEDA_SIMPAN = 8000;   // jeda setelah proses simpan selesai
    let masukSejak = 0;         // kapan user tiba di halaman Absensi (0 = tidak sedang di sana)
    let tundaSampai = 0;        // sampai kapan buka-otomatis ditahan
    let kosongSejak = 0;        // kapan halaman kamera mulai terlihat tanpa sesi absen
    const aktif = id => !!document.getElementById(id)?.classList.contains('active');

    function cek() {
        const a = window.absensi;
        // Halaman kamera yang terbuka tanpa sesi absen (mis. aplikasi dimuat ulang saat
        // kamera terbuka) hanya menampilkan layar kosong - arahkan kembali ke Absensi.
        const fr = window.faceRecognition;
        if (aktif('page-face-recognition') && fr && !fr.currentAction && !fr.stream && !fr.photoCaptured) {
            if (!kosongSejak) kosongSejak = Date.now();
            else if (Date.now() - kosongSejak > 2500) { kosongSejak = 0; router.navigate('absensi'); }
        } else kosongSejak = 0;

        if (a && a._pendingAction) tundaSampai = Date.now() + JEDA_SIMPAN;
        if (!a || !aktif('page-absensi') || router.currentPage !== 'absensi' || document.hidden || !a._pageDataLoaded) return;

        // Segarkan tombol begitu ada sesi yang baru buka.
        const kini = a._getSessions().map(s => a._isSessionOpen(s.opensAt)).join();
        if (statusBuka !== undefined && statusBuka !== kini) a.updateUI();
        statusBuka = kini;

        // Animasi pada badge yang baru tercatat.
        const t = tombolTerakhir && document.getElementById(tombolTerakhir);
        if (t && Date.now() < batasAnimasi && t.classList.contains('completed')) {
            t.classList.add('ak-done');
            setTimeout(() => t.classList.remove('ak-done'), 2400);
            tombolTerakhir = null;
        }

        if (sudahKunjungan || !masukSejak || Date.now() - masukSejak < JEDA_MASUK || Date.now() < tundaSampai) return;
        if (Date.now() < siapSejak || a._pendingAction || a.currentState === 'excused' || !a._hasProfilePhoto()) return;
        // Jangan menyela kalau ada dialog yang sedang terbuka.
        const dialog = [...document.querySelectorAll('.modal-overlay, .fm-overlay')];
        if (dialog.some(m => m.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }))) return;

        for (const [field, id] of SESI) {
            const btn = document.getElementById(id);
            if (!btn || btn.disabled || !btn.offsetParent || a.attendanceData[field]) continue;
            const sesi = a._getSessions().find(s => s.field === field);
            if (!sesi) continue;
            sudahKunjungan = true;
            btn.click();
            return;
        }
    }

    // Hanya MENGAMATI router.showPage (kode aslinya tetap dipanggil apa adanya).
    function amatiNavigasi() {
        if (typeof router === 'undefined' || router.__akDiamati) return;
        router.__akDiamati = true;
        const asli = router.showPage;
        router.showPage = function (page, ...sisa) {
            const sebelum = this.currentPage;
            const a = window.absensi;
            if (page === 'absensi' && sebelum !== 'absensi') {
                // Tiba di Absensi: dianggap pilihan user hanya kalau tidak ada proses simpan
                // yang sedang berjalan dan bukan datang dari halaman kamera.
                const dariSimpan = !!(a && a._pendingAction);
                if (dariSimpan) tundaSampai = Date.now() + JEDA_SIMPAN;
                masukSejak = Date.now();
                // Datang dari menu lain = kunjungan baru, kamera boleh muncul lagi.
                // Datang dari kamera (✕ / selesai absen) atau dari proses simpan = tidak.
                sudahKunjungan = sebelum === 'face-recognition' || dariSimpan;
            } else if (page !== 'absensi') {
                masukSejak = 0;
            }
            return asli.call(this, page, ...sisa);
        };
    }

    function pasang() {
        const halaman = document.getElementById('page-face-recognition');
        if (!halaman) return;
        amatiNavigasi();
        if (aktif('page-absensi') && !masukSejak) masukSejak = Date.now();

        const tutup = document.createElement('button');
        tutup.type = 'button';
        tutup.className = 'ak-close';
        tutup.setAttribute('aria-label', 'Tutup kamera');
        tutup.innerHTML = '<i class="fas fa-times"></i>';
        tutup.onclick = () => router.navigate('absensi');
        halaman.querySelector('.face-rec-container').appendChild(tutup);

        // Transisi keluar saat kembali dari kamera ke badge absen.
        let terbuka = aktif('page-face-recognition');
        new MutationObserver(() => {
            const sekarang = halaman.classList.contains('active');
            if (sekarang === terbuka) return;
            terbuka = sekarang;
            if (sekarang) { halaman.classList.remove('fr-leaving'); return; }
            if (!aktif('page-absensi')) return;
            halaman.classList.add('fr-leaving');
            setTimeout(() => halaman.classList.remove('fr-leaving'), 320);
            siapSejak = Date.now() + 4000;
            batasAnimasi = Date.now() + 15000;
        }).observe(halaman, { attributes: true, attributeFilter: ['class'] });

        // Catat tombol yang dipakai (otomatis maupun manual).
        SESI.forEach(([, id]) => document.getElementById(id)?.addEventListener('click', () => { tombolTerakhir = id; }));

        setInterval(cek, 1000);
    }
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', pasang) : pasang();
})();

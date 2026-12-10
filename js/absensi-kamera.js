/* Buka kamera otomatis saat sesi absen sudah bisa diisi. Memakai tombol yang sudah ada,
   jadi semua aturan (jam buka, kunci Siang 2, sesi lewat) tetap berlaku. */
(() => {
    // Hapus salah satu bila sesi itu tidak mau dibuka otomatis.
    const SESI = [
        ['clockIn', 'btn-clock-in'], ['breakStart', 'btn-break'],
        ['breakEnd', 'btn-after-break'], ['clockOut', 'btn-clock-out']
    ];
    const sudah = new Set();   // tiap sesi hanya dibuka otomatis sekali (tidak berulang kalau ditutup)
    let statusBuka, siapSejak = 0, tombolTerakhir = null, batasAnimasi = 0;
    const aktif = id => !!document.getElementById(id)?.classList.contains('active');

    function cek() {
        const a = window.absensi;
        if (!a || !aktif('page-absensi') || document.hidden || !a._pageDataLoaded) return;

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

        if (Date.now() < siapSejak || a._pendingAction || a.currentState === 'excused' || !a._hasProfilePhoto()) return;
        // Jangan menyela kalau ada dialog yang sedang terbuka.
        const dialog = [...document.querySelectorAll('.modal-overlay, .fm-overlay')];
        if (dialog.some(m => m.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }))) return;

        for (const [field, id] of SESI) {
            const btn = document.getElementById(id);
            if (!btn || btn.disabled || !btn.offsetParent || a.attendanceData[field]) continue;
            const sesi = a._getSessions().find(s => s.field === field);
            if (!sesi) continue;
            const kunci = [a.attendanceData.date, field, sesi.opensAt].join('|');
            if (sudah.has(kunci)) continue;
            sudah.add(kunci);
            btn.click();
            return;
        }
    }

    function pasang() {
        const halaman = document.getElementById('page-face-recognition');
        if (!halaman) return;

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

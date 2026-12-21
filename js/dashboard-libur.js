/**
 * Dashboard Karyawan - badge "Hari Libur Nasional" (HANYA TAMBAHAN).
 * File ini tidak mengubah fungsi apa pun di dashboard.js / dashboard-modern.js / absensi.js. Tugasnya:
 *   - kalau HARI INI tanggal merah, tampilkan badge di bawah chip Shift pada hero dashboard;
 *   - Reguler (tidak ada absensi)  -> "Tidak ada absensi hari ini"
 *   - Operator / yang terjadwal jaga -> "Tetap absen sesuai jadwal jaga"
 * Penentu "masih absen atau tidak" = hasil checkAttendanceAccess() yang sama dengan halaman Absensi.
 */
(function () {
    'use strict';

    var TZ = 'Asia/Makassar';
    var cache = {};      // tahun -> Promise peta tanggal merah (hanya yang berhasil disimpan)
    var sedangJalan = false;

    function $(id) { return document.getElementById(id); }

    function hariIni() {
        // yyyy-MM-dd menurut WITA (en-CA memberi format ISO)
        return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    }

    function petaLibur(tahun) {
        if (!cache[tahun]) {
            cache[tahun] = Promise.resolve(window.api.getHolidayDates(Number(tahun)))
                .then(function (r) {
                    if (r && r.success && r.data && typeof r.data === 'object') return r.data;
                    throw new Error('kosong');
                })
                .catch(function () { delete cache[tahun]; return {}; });
        }
        return cache[tahun];
    }

    function bangun(nama, status) {
        var el = document.createElement('div');
        el.id = 'dm-libur';
        el.className = 'dml';
        el.setAttribute('role', 'status');

        var ic = document.createElement('span');
        ic.className = 'dml-ic';
        ic.innerHTML = '<i class="fas fa-flag"></i>';

        var tx = document.createElement('div');
        tx.className = 'dml-tx';
        var k = document.createElement('span');
        k.className = 'dml-k';
        k.textContent = 'Hari Libur Nasional';
        var n = document.createElement('strong');
        n.className = 'dml-n';
        n.textContent = nama;
        tx.appendChild(k);
        tx.appendChild(n);

        var st = document.createElement('span');
        if (status === 'kerja') {
            st.className = 'dml-st dml-kerja';
            st.innerHTML = '<i class="fas fa-user-clock"></i> Tetap absen sesuai jadwal jaga';
        } else if (status === 'libur') {
            st.className = 'dml-st dml-libur';
            st.innerHTML = '<i class="fas fa-mug-hot"></i> Tidak ada absensi hari ini';
        } else {
            st.className = 'dml-st dml-libur';
            st.innerHTML = '<i class="fas fa-circle-info"></i> Cek jadwal di menu Absensi';
        }

        el.appendChild(ic);
        el.appendChild(tx);
        el.appendChild(st);
        return el;
    }

    async function tampilkan() {
        if (sedangJalan) return;
        sedangJalan = true;
        try {
            var page = $('page-dashboard');
            if (!page || !page.classList.contains('active')) return;
            var chip = $('welcome-shift');
            if (!chip || !chip.parentNode || !window.api || !window.auth) return;

            var ymd = hariIni();
            var peta = await petaLibur(ymd.slice(0, 4));
            var nama = peta[ymd] || '';
            var lama = $('dm-libur');
            if (!nama) { if (lama) lama.remove(); return; }

            var status = 'unknown';
            try {
                var u = window.auth.getCurrentUser() || {};
                var r = await window.api.checkAttendanceAccess(u.employeeId || u.id);
                if (r && r.success && r.data) status = r.data.canAccess ? 'kerja' : 'libur';
            } catch (e) { /* status tetap "unknown" */ }

            var baru = bangun(nama, status);
            if (lama) lama.remove();
            chip.parentNode.insertBefore(baru, chip.nextSibling);
        } catch (e) {
            console.error('Badge hari libur dashboard gagal:', e);
        } finally {
            sedangJalan = false;
        }
    }

    function init() {
        var page = $('page-dashboard');
        if (!page) return;
        if (window.MutationObserver) {
            var dulu = page.classList.contains('active');
            new MutationObserver(function () {
                var kini = page.classList.contains('active');
                if (kini && !dulu) setTimeout(tampilkan, 600); // beri waktu dashboard.js menyiapkan hero
                dulu = kini;
            }).observe(page, { attributes: true, attributeFilter: ['class'] });
        }
        setTimeout(tampilkan, 1500);                       // buka langsung di dashboard
        setInterval(tampilkan, 30 * 60 * 1000);            // lewat tengah malam: badge ikut berganti
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();

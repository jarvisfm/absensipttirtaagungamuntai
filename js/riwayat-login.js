/**
 * Riwayat Login Akun (HANYA TAMBAHAN - tidak mengubah auth.js / api.js / settings.js).
 *  1) Pencatat: begitu token sesi di perangkat ini berubah (artinya baru login, lewat jalur apa pun),
 *     kirim 1 catatan ke backend (recordLoginHistory) berisi ciri perangkat. Login yang gagal tidak tercatat.
 *  2) Tampilan: kartu "Riwayat Login Akun" di Settings (khusus Admin) - siapa saja yang masuk ke tiap akun,
 *     dari perangkat apa, dan akun mana yang dipakai dari banyak perangkat.
 */
(function () {
    'use strict';

    var KEY_TOKEN = 'lh_last_token';
    var KEY_DEVICE = 'lh_device_id';

    function $(id) { return document.getElementById(id); }
    function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

    /* ---------- 1) Pencatat ---------- */

    function idPerangkat() {
        var d = '';
        try { d = localStorage.getItem(KEY_DEVICE) || ''; } catch (e) { /* abaikan */ }
        if (!d) {
            d = (window.crypto && crypto.randomUUID) ? crypto.randomUUID().replace(/-/g, '')
                : (Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
            try { localStorage.setItem(KEY_DEVICE, d); } catch (e) { /* abaikan */ }
        }
        return d;
    }

    function ciriPerangkat() {
        var ua = navigator.userAgent || '';
        var browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
            : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser lain';
        var os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
            : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'OS lain';
        var jenis = /iPad|Tablet/.test(ua) ? 'Tablet' : /Mobi|Android|iPhone/.test(ua) ? 'HP' : 'Komputer';
        var zona = '';
        try { zona = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* abaikan */ }
        return {
            deviceId: idPerangkat(), browser: browser, os: os, jenis: jenis,
            layar: (screen && screen.width ? screen.width + 'x' + screen.height : ''),
            zona: zona, bahasa: navigator.language || '', userAgent: ua
        };
    }

    var mengirim = false;
    async function catatLogin() {
        if (mengirim || !window.auth || !window.api) return;
        var u = window.auth.getCurrentUser && window.auth.getCurrentUser();
        if (!u || !u.sessionToken) return;
        var tanda = String(u.id) + ':' + u.sessionToken;
        var terakhir = '';
        try { terakhir = localStorage.getItem(KEY_TOKEN) || ''; } catch (e) { /* abaikan */ }
        if (terakhir === tanda) return;
        mengirim = true;
        try {
            var r = await window.api.request('recordLoginHistory', Object.assign({}, window.api._pbAuth(), ciriPerangkat()));
            if (r && r.success) { try { localStorage.setItem(KEY_TOKEN, tanda); } catch (e) { /* abaikan */ } }
        } catch (e) { /* dicoba lagi pada pengecekan berikutnya */ }
        finally { mengirim = false; }
    }

    /* ---------- 2) Kartu di Settings ---------- */

    var st = { q: '', role: '', days: 30, offset: 0, rows: [], data: null, timer: null, loading: false };

    function waktuRelatif(teks) {
        // "yyyy-MM-dd HH:mm:ss" WITA -> relatif + mutlak
        var m = String(teks || '').match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
        if (!m) return { rel: '', abs: esc(teks) };
        var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5]);
        var s = Math.max(0, Math.round((Date.now() - t) / 1000));
        var rel = s < 60 ? 'Baru saja' : s < 3600 ? Math.floor(s / 60) + ' menit lalu' : s < 86400 ? Math.floor(s / 3600) + ' jam lalu' : Math.floor(s / 86400) + ' hari lalu';
        var bln = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'][+m[2] - 1];
        return { rel: rel, abs: (+m[3]) + ' ' + bln + ' ' + m[1] + ', ' + m[4] + ':' + m[5] };
    }

    function ikonJenis(j) { return j === 'HP' ? 'fa-mobile-screen' : j === 'Tablet' ? 'fa-tablet-screen-button' : 'fa-desktop'; }

    function kartu() {
        return '' +
            '<div class="st-card-head"><span class="st-ic st-ic-blue"><i class="fas fa-user-shield"></i></span>' +
            '<div><h3>Riwayat Login Akun</h3><p>Siapa saja yang masuk ke tiap akun, dari perangkat apa (90 hari terakhir)</p></div>' +
            '<button type="button" class="rl-refresh" id="rl-refresh" title="Muat ulang"><i class="fas fa-rotate"></i></button></div>' +
            '<div class="rl-bar">' +
            '<label class="rl-search"><i class="fas fa-search"></i><input type="search" id="rl-q" placeholder="Cari nama atau username" autocomplete="off"></label>' +
            '<select id="rl-role" aria-label="Jenis akun"><option value="">Semua akun</option><option value="admin">Akun Admin</option><option value="karyawan">Akun Karyawan</option></select>' +
            '<select id="rl-days" aria-label="Periode"><option value="7">7 hari</option><option value="30" selected>30 hari</option><option value="90">90 hari</option></select></div>' +
            '<div id="rl-body"><div class="rl-empty"><i class="fas fa-circle-notch fa-spin"></i> Memuat riwayat...</div></div>';
    }

    function gambar() {
        var body = $('rl-body');
        if (!body) return;
        var d = st.data;
        if (!d) return;
        var html = '<div class="rl-sum"><span><b>' + d.total + '</b> login</span><span><b>' + d.akun + '</b> akun</span><span><b>' + d.perangkat + '</b> perangkat</span></div>';
        if (d.banyakPerangkat && d.banyakPerangkat.length) {
            html += '<div class="rl-warn"><div class="rl-warn-t"><i class="fas fa-triangle-exclamation"></i> Akun yang dipakai dari lebih dari 1 perangkat</div><div class="rl-chips">' +
                d.banyakPerangkat.map(function (a) {
                    return '<span class="rl-chip"><b>' + esc(a.nama || a.username) + '</b>' + (a.role === 'admin' ? ' <em>Admin</em>' : '') + ' &middot; ' + a.perangkat + ' perangkat &middot; ' + a.login + 'x login</span>';
                }).join('') + '</div></div>';
        }
        if (!st.rows.length) {
            html += '<div class="rl-empty"><i class="fas fa-inbox"></i> Belum ada login tercatat pada filter ini.</div>';
        } else {
            html += '<div class="rl-list">' + st.rows.map(function (r) {
                var w = waktuRelatif(r.waktu);
                return '<div class="rl-row">' +
                    '<span class="rl-dev"><i class="fas ' + ikonJenis(r.jenis) + '"></i></span>' +
                    '<div class="rl-main"><div class="rl-who"><b>' + esc(r.nama || r.username) + '</b>' +
                    '<span class="rl-role ' + (r.role === 'admin' ? 'adm' : '') + '">' + (r.role === 'admin' ? 'Admin' : 'Karyawan') + '</span>' +
                    (r.baru ? '<span class="rl-new" title="Perangkat ini pertama kali tercatat untuk akun ini">Perangkat baru</span>' : '') + '</div>' +
                    '<div class="rl-meta">@' + esc(r.username) + ' &middot; ' + esc(r.browser) + ' di ' + esc(r.os) + ' (' + esc(r.jenis) + ')' +
                    (r.perangkatId ? ' &middot; ID perangkat ' + esc(r.perangkatId) : '') + '</div></div>' +
                    '<div class="rl-time"><b>' + w.rel + '</b><span>' + w.abs + '</span></div></div>';
            }).join('') + '</div>' +
                (d.adaLagi ? '<button type="button" class="rl-more" id="rl-more">Tampilkan lebih banyak</button>' : '');
        }
        body.innerHTML = html;
        var more = $('rl-more');
        if (more) more.onclick = function () { muat(true); };
    }

    async function muat(tambah) {
        if (st.loading || !window.api) return;
        st.loading = true;
        var body = $('rl-body');
        if (!tambah) { st.offset = 0; if (body && !st.data) body.innerHTML = '<div class="rl-empty"><i class="fas fa-circle-notch fa-spin"></i> Memuat riwayat...</div>'; }
        try {
            var r = await window.api.request('getLoginHistory', Object.assign({}, window.api._pbAuth(), { q: st.q, role: st.role, days: st.days, limit: 50, offset: st.offset }));
            if (!r || !r.success) throw new Error((r && r.error) || 'Gagal memuat riwayat login');
            st.data = r.data;
            st.rows = tambah ? st.rows.concat(r.data.rows) : r.data.rows;
            st.offset = st.rows.length;
            gambar();
        } catch (e) {
            if (body) body.innerHTML = '<div class="rl-empty rl-err"><i class="fas fa-circle-exclamation"></i> ' + esc(e.message || 'Gagal memuat') + '</div>';
        } finally { st.loading = false; }
    }

    function pasangKartu() {
        var page = $('page-settings');
        if (!page || !page.classList.contains('active')) return;
        if (!window.auth || !window.auth.isAdmin || !window.auth.isAdmin()) return;
        var grid = page.querySelector('.settings-grid');
        if (!grid) return;
        var ada = $('st-login-card');
        if (!ada) {
            ada = document.createElement('div');
            ada.className = 'settings-card st-card';
            ada.id = 'st-login-card';
            ada.innerHTML = kartu();
            grid.appendChild(ada);
            $('rl-refresh').onclick = function () { muat(false); };
            $('rl-role').onchange = function () { st.role = this.value; muat(false); };
            $('rl-days').onchange = function () { st.days = +this.value; muat(false); };
            $('rl-q').oninput = function () { var v = this.value; clearTimeout(st.timer); st.timer = setTimeout(function () { st.q = v.trim(); muat(false); }, 350); };
        }
        muat(false);
    }

    function init() {
        // pencatat: cek tiap beberapa detik (murah: hanya membandingkan token) dan saat tab aktif lagi
        setInterval(catatLogin, 4000);
        document.addEventListener('visibilitychange', function () { if (!document.hidden) catatLogin(); });
        setTimeout(catatLogin, 1500);

        var page = $('page-settings');
        if (page && window.MutationObserver) {
            var dulu = page.classList.contains('active');
            new MutationObserver(function () {
                var kini = page.classList.contains('active');
                if (kini && !dulu) setTimeout(pasangKartu, 300);
                dulu = kini;
            }).observe(page, { attributes: true, attributeFilter: ['class'] });
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();

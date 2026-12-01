/* Dropdown kategori di sidebar Menu Admin (index.html: ul#admin-nav-list > li.nav-group).
   - klik judul kategori = buka/tutup; status buka/tutup diingat per perangkat (localStorage).
   - kategori yang berisi menu AKTIF otomatis terbuka & ditandai.
   - saat sidebar diminimize, semua menu tetap tampil (ikon + tooltip) - lihat css/sidebar-groups.css. */
(function () {
    const KEY = 'taa_nav_groups_closed';
    function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } }
    function save(o) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) { /* abaikan */ } }

    function setClosed(g, closed) {
        g.classList.toggle('is-closed', closed);
        const h = g.querySelector('.nav-group-head');
        if (h) h.setAttribute('aria-expanded', closed ? 'false' : 'true');
    }
    function syncActive(autoOpen) {
        document.querySelectorAll('#admin-nav-list .nav-group').forEach(g => {
            const has = !!g.querySelector('.nav-item.active');
            g.classList.toggle('has-active', has);
            if (has && autoOpen && g.classList.contains('is-closed')) setClosed(g, false);
        });
    }
    function init() {
        const list = document.getElementById('admin-nav-list');
        if (!list || list.dataset.grpInit) return;
        list.dataset.grpInit = '1';
        const closed = load();
        list.querySelectorAll('.nav-group').forEach(g => {
            setClosed(g, !!closed[g.dataset.group]);
            const h = g.querySelector('.nav-group-head');
            h.addEventListener('click', () => {
                const c = !g.classList.contains('is-closed');
                setClosed(g, c);
                const st = load(); st[g.dataset.group] = c; save(st);
            });
        });
        // tooltip nama menu (berguna saat sidebar diminimize)
        list.querySelectorAll('.nav-link').forEach(a => {
            const sp = a.querySelector('span');
            if (sp && !a.title) a.title = sp.textContent.trim();
        });
        syncActive(true);
        // menu aktif berubah (klik / navigasi dari kode lain) -> buka kategorinya
        new MutationObserver(() => syncActive(true)).observe(list, { subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

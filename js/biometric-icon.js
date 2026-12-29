/**
 * Ikon login biometrik menyesuaikan perangkat (HANYA TAMBAHAN - tidak mengubah auth.js / index.html lainnya).
 *   - iPhone/iPad berlayar modern (Face ID)  -> ikon Face ID, tooltip "Masuk dengan Face ID"
 *   - Android, Mac, Windows, iPhone/iPad bertombol Home (Touch ID), dan semua yang tidak yakin -> ikon sidik jari (tetap)
 * Browser tidak memberi tahu jenis biometrik yang dipakai, jadi ini tebakan berdasarkan perangkat:
 *   iPhone: sisi terpanjang layar >= 812 px = Face ID (iPhone X ke atas); iPad: >= 1194 px = iPad Pro (Face ID).
 * Koreksi manual per perangkat (kalau tebakannya meleset): jalankan di console
 *   localStorage.setItem('biometric_icon', 'face')   atau   'finger'   lalu muat ulang.
 */
(function () {
    'use strict';

    function deteksi() {
        try {
            var paksa = localStorage.getItem('biometric_icon');
            if (paksa === 'face' || paksa === 'finger') return paksa;
        } catch (e) { /* abaikan */ }

        var ua = navigator.userAgent || '';
        var sisi = Math.max(screen.width || 0, screen.height || 0);
        var iPhone = /iPhone/.test(ua);
        var iPad = /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPadOS menyamar sebagai Mac
        if (iPhone) return sisi >= 812 ? 'face' : 'finger';
        if (iPad) return sisi >= 1194 ? 'face' : 'finger';
        return 'finger';
    }

    if (deteksi() !== 'face') return; // selain Face ID: tidak ada yang diubah sama sekali

    var SVG_NS = 'http://www.w3.org/2000/svg';
    var IKON = '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/>' +
        '<path d="M9 9.5v1.5M15 9.5v1.5M12 9.5v4h-1"/><path d="M9 16c.9.8 1.9 1.2 3 1.2s2.1-.4 3-1.2"/>';

    function gantiIkon(i) {
        if (i.dataset.bioDone || i.closest('.aso-card')) return; // .aso-card = overlay lain, bukan biometrik
        i.dataset.bioDone = '1';
        var fs = '';
        try { fs = getComputedStyle(i).fontSize; } catch (e) { /* abaikan */ }
        var s = document.createElementNS(SVG_NS, 'svg');
        s.setAttribute('viewBox', '0 0 24 24');
        s.setAttribute('aria-hidden', 'true');
        s.setAttribute('class', 'bio-faceid');
        s.setAttribute('fill', 'none');
        s.setAttribute('stroke', 'currentColor');
        s.setAttribute('stroke-width', '1.8');
        s.setAttribute('stroke-linecap', 'round');
        s.setAttribute('stroke-linejoin', 'round');
        s.style.cssText = 'display:inline-block;vertical-align:-0.15em;flex:none;width:' + (fs || '1em') + ';height:' + (fs || '1em') + ';' + (i.style.color ? 'color:' + i.style.color + ';' : '');
        s.innerHTML = IKON;
        i.parentNode.replaceChild(s, i);
    }

    function teksLogin() {
        var b = document.getElementById('btn-biometric-login');
        if (!b || b.dataset.bioTeks) return;
        b.dataset.bioTeks = '1';
        b.setAttribute('title', 'Masuk dengan Face ID');
        b.setAttribute('aria-label', 'Masuk dengan Face ID');
        var sp = b.querySelector('span');
        if (sp) sp.textContent = 'Masuk dengan Face ID';
    }

    function sapu(akar) {
        (akar || document).querySelectorAll('i.fa-fingerprint').forEach(gantiIkon);
        teksLogin();
    }

    function mulai() {
        sapu(document);
        new MutationObserver(function (muts) {
            for (var m = 0; m < muts.length; m++) {
                var tambah = muts[m].addedNodes;
                for (var n = 0; n < tambah.length; n++) {
                    var el = tambah[n];
                    if (el.nodeType !== 1) continue;
                    if (el.matches && el.matches('i.fa-fingerprint')) gantiIkon(el);
                    else if (el.querySelectorAll) sapu(el);
                }
            }
        }).observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mulai);
    else mulai();
})();

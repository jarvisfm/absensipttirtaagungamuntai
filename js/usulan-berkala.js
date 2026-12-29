// Pengingat usulan KGB & Pangkat: popup karyawan, tabel dashboard admin, centang manual di Setting.
(function () {
    const NAMA = { kgb: 'KGB (Kenaikan Gaji Berkala)', pangkat: 'Kenaikan Pangkat' };
    const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const tgl = v => v ? v.split('-').reverse().join('-') : '-';
    const tampil = id => { const el = document.getElementById(id); return el && el.offsetParent !== null ? el : null; };
    const ambil = statistikSemua => api.request('getUsulanBerkala', { statistik: !!statistikSemua, ...api._pbAuth() });
    const sudah = {};
    // Spinner + progress bar berjalan (durasi server tidak diketahui, jadi tanpa persentase).
    const loading = teks => `<div role="status" style="text-align:center;padding:1rem 0;font-size:.85rem;color:var(--text-muted);">
        <i class="fas fa-circle-notch fa-spin" style="font-size:1.5rem;color:var(--color-primary);"></i>
        <div style="margin:.5rem 0;">${teks}</div>
        <div style="height:6px;max-width:320px;margin:auto;border-radius:99px;background:rgba(245,158,11,.18);overflow:hidden;">
            <div class="ub-bar" style="width:40%;height:100%;border-radius:99px;background:var(--color-primary);"></div>
        </div></div>`;
    const gaya = document.createElement('style');
    gaya.textContent = '.ub-bar{animation:ubJalan 1.1s ease-in-out infinite}@keyframes ubJalan{from{transform:translateX(-100%)}to{transform:translateX(250%)}}';
    document.head.appendChild(gaya);

    async function popup(user) {
        const res = await ambil();
        if (!res.success || !res.data.length) return;
        const o = document.createElement('div');
        o.className = 'modal-overlay';
        o.style.cssText = 'display:flex;z-index:9000;align-items:center;';
        o.innerHTML = `<div class="modal-container" style="max-width:360px;width:92%;padding:1.5rem;text-align:center;border-radius:16px;">
            <div style="width:56px;height:56px;border-radius:50%;background:#FFF4E0;color:#D97706;display:flex;align-items:center;justify-content:center;margin:0 auto 1rem;font-size:1.4rem;"><i class="fas fa-arrow-trend-up"></i></div>
            <h3 style="font-size:1.05rem;margin-bottom:.5rem;">Waktunya Mengusulkan</h3>
            ${res.data.map(d => `<p style="font-size:.85rem;margin:.35rem 0;"><b>${NAMA[d.jenis]}</b><br>Jatuh tempo: ${tgl(d.jatuhTempo)}</p>`).join('')}
            <p style="font-size:.8rem;color:var(--text-muted);">Silakan ajukan atau unggah berkas Anda.</p>
            <div style="display:flex;gap:8px;margin-top:1rem;">
                <button type="button" data-a="nanti" style="flex:1;padding:10px;border-radius:8px;border:1px solid var(--border-color);background:none;cursor:pointer;">Nanti Saja</button>
                <button type="button" data-a="buka" style="flex:1;padding:10px;border-radius:8px;border:none;background:var(--color-primary);color:#fff;font-weight:600;cursor:pointer;">Buka Menu</button>
            </div></div>`;
        o.addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            o.remove();
            if (b.dataset.a === 'buka' && window.router) router.navigate('kgb');
        });
        document.body.appendChild(o);
    }

    async function statistik(anchor) {
        const kartu = document.createElement('div');
        kartu.id = 'ub-stat';
        kartu.style.cssText = 'background:var(--card-bg,#fff);border-radius:16px;padding:1rem;margin-top:1rem;box-shadow:0 4px 16px rgba(15,23,42,.08);grid-column:1/-1;';
        kartu.innerHTML = loading('Memuat usulan KGB &amp; Pangkat…');
        (anchor.parentElement || anchor).after(kartu);
        const res = await ambil(true);
        if (!res.success) { kartu.textContent = res.error || 'Gagal memuat usulan KGB & Pangkat'; return; }
        kartu.innerHTML = `<h3 style="font-size:.95rem;margin-bottom:.6rem;">Usulan KGB &amp; Pangkat (${res.data.length})</h3>
            <div style="overflow:auto;max-height:320px;"><table style="width:100%;font-size:.8rem;text-align:left;border-collapse:collapse;">
            <tr><th>NIK</th><th>Nama</th><th>Usulan</th><th>TMT Terakhir</th><th>Jatuh Tempo</th></tr>
            ${res.data.map(d => `<tr style="border-top:1px solid var(--border-color);"><td style="padding:.45rem 0;">${esc(d.nik)}</td><td>${esc(d.nama)}</td><td>${d.jenis === 'kgb' ? 'KGB' : 'Pangkat'}</td><td>${tgl(d.tmtTerakhir)}</td><td>${tgl(d.jatuhTempo)}</td></tr>`).join('') || '<tr><td colspan="5">Belum ada yang perlu mengusulkan.</td></tr>'}
            </table></div>`;
    }

    async function pengaturan(wadah) {
        const kartu = document.createElement('div');
        kartu.id = 'ub-set';
        kartu.style.cssText = 'background:var(--card-bg,#fff);border-radius:16px;padding:1rem;margin-top:1rem;';
        kartu.innerHTML = loading('Memuat daftar karyawan…');
        wadah.appendChild(kartu);
        const res = await ambil();
        if (!res.success || !res.manual) { kartu.textContent = res.error || 'Khusus Admin'; return; }
        const cek = (j, id) => `<input type="checkbox" data-j="${j}" value="${esc(id)}" ${res.manual[j].includes(id) ? 'checked' : ''}>`;
        kartu.innerHTML = `<h3 style="font-size:1rem;">Usulan KGB &amp; Pangkat (manual)</h3>
            <p style="font-size:.8rem;color:var(--text-muted);">Centang yang harus mengusulkan atau mengunggah berkas. Hilangkan centang bila sudah selesai.</p>
            <input type="search" placeholder="Cari nama…" style="width:100%;padding:8px 10px;border:1px solid var(--border-color);border-radius:8px;">
            <div style="max-height:320px;overflow:auto;margin:.6rem 0;font-size:.82rem;">
            <div style="display:flex;font-weight:700;"><span style="flex:1;">Nama</span><span style="width:60px;">KGB</span><span style="width:60px;">Pangkat</span></div>
            ${res.karyawan.map(k => `<div data-nama="${esc(k.nama.toLowerCase())}" style="display:flex;padding:6px 0;border-top:1px solid var(--border-color);"><span style="flex:1;">${esc(k.nama)}</span><span style="width:60px;">${cek('kgb', k.id)}</span><span style="width:60px;">${cek('pangkat', k.id)}</span></div>`).join('')}
            </div>
            <button type="button" style="padding:10px 16px;border:none;border-radius:8px;background:var(--color-primary);color:#fff;font-weight:600;cursor:pointer;">Simpan Usulan</button>`;
        kartu.querySelector('input[type=search]').addEventListener('input', e => {
            const q = e.target.value.toLowerCase();
            kartu.querySelectorAll('[data-nama]').forEach(r => { r.style.display = r.dataset.nama.includes(q) ? 'flex' : 'none'; });
        });
        kartu.querySelector('button').addEventListener('click', async () => {
            const pilih = j => Array.from(kartu.querySelectorAll(`input[data-j="${j}"]:checked`)).map(i => i.value);
            const tombol = kartu.querySelector('button');
            tombol.disabled = true;
            tombol.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Menyimpan…';
            const proses = document.createElement('div');
            proses.innerHTML = loading('Menyimpan usulan…');
            tombol.before(proses);
            let r;
            try {
                r = await api.request('saveUsulanBerkala', { kgb: pilih('kgb'), pangkat: pilih('pangkat'), ...api._pbAuth() });
            } catch (e) {
                r = { success: false, error: 'Gagal menyimpan, periksa koneksi' };
            }
            proses.remove();
            tombol.disabled = false;
            tombol.textContent = 'Simpan Usulan';
            if (window.toast) r.success ? toast.success('Usulan disimpan') : toast.error(r.error || 'Gagal menyimpan');
            const s = document.getElementById('ub-stat');
            if (s && r.success) s.remove();
        });
    }

    setInterval(() => {
        const user = window.auth && auth.getCurrentUser ? auth.getCurrentUser() : (typeof auth !== 'undefined' ? auth.getCurrentUser() : null);
        if (!user) { Object.keys(sudah).forEach(k => delete sudah[k]); ['ub-stat', 'ub-set'].forEach(i => { const el = document.getElementById(i); if (el) el.remove(); }); return; }
        const pw = document.getElementById('modal-change-password-required');
        const passwordTerbuka = pw && pw.style.display === 'flex';
        const lewat = e => console.error('Usulan berkala:', e);
        if (tampil('page-dashboard') && !passwordTerbuka && !sudah[user.id]) { sudah[user.id] = true; popup(user).catch(lewat); }
        const anchor = tampil('admin-pensiun-table') || tampil('dashboard-pensiun-table');
        const lama = document.getElementById('ub-stat');
        if (lama && anchor && lama.offsetParent === null) lama.remove(); // pindah dashboard (mode Admin/Karyawan)
        if (anchor && !document.getElementById('ub-stat')) statistik(anchor).catch(lewat);
        const set = tampil('page-settings');
        if (set && !document.getElementById('ub-set')) pengaturan(set.querySelector('.settings-container') || set).catch(lewat);
    }, 1000);
})();

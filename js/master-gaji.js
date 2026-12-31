// Master Gaji > Gaji. Rumus mengikuti contoh Excel.
const masterGaji = {
    data: [], kat: 'Karyawan Tetap', periode: '',
    ISIAN: [['lama', 'Gaji Pokok Lama'], ['kinerja', 'Kinerja'], ['jabatanT', 'Jabatan'], ['perumahan', 'Perumahan'], ['air', 'Air']],

    awal(k) {
        const o = { lama: 0, kinerja: 0, jabatanT: 0, perumahan: 0, air: 0, pajak: 0, pensiun: null };
        if (k.statusPekerjaan !== 'Karyawan Tetap') return { ...o, lama: 2900000, kinerja: 700000, air: 300000 };
        const t = [[0, 0, 2200000, 0], [5650000, 1350000, 850000, 300000], [5650000, 1350000, 850000, 300000],
            [4000000, 700000, 700000, 300000], [2750000, 0, 435000, 300000]][tukin.peringkat(k)];
        const fung = /fungsional|jafung/i.test(k.jabatan) ? [4000000, 700000, 700000, 300000] : t;
        return { ...o, kinerja: fung[0], jabatanT: fung[1], perumahan: fung[2], air: fung[3] };
    },

    // Keluarga: kawin 10% + 5% per anak (maks. 2) dari Gaji Pokok Lama. Pensiun: 5% dari Jumlah (karyawan tetap).
    hitung(k) {
        const v = k.isian, st = String(k.statusPernikahan).replace(/\s/g, '').toUpperCase();
        const anak = Math.min(Number((st.match(/\/(\d)/) || [])[1]) || 0, 2);
        const persen = (st.startsWith('K/') ? 10 : 0) + anak * 5;
        const direktur = tukin.peringkat(k) === 0;
        const keluarga = direktur ? 0 : Math.round(v.lama * persen / 100);
        const baru = direktur ? v.lama : v.lama + v.kinerja + v.jabatanT + v.perumahan + v.air;
        const jumlah = direktur ? baru + v.kinerja + v.jabatanT + v.perumahan + v.air : baru + keluarga;
        const auto = k.statusPekerjaan === 'Karyawan Tetap' ? jumlah * 0.05 : 0;
        return { keluarga, baru, jumlah, auto, pensiun: v.pensiun === null ? auto : v.pensiun };
    },

    masaKerja(k) {
        const m = k.mulai.match(/^(\d{4})-(\d{1,2})/) || (k.mulai.match(/(\d{1,2})[-\/](\d{4})$/) || []).map((x, i, a) => i === 1 ? a[2] : i === 2 ? a[1] : x);
        if (!m.length) return '-';
        const [y, b] = this.periode.split('-').map(Number), n = (y - m[1]) * 12 + b - m[2];
        return n < 0 ? '-' : Math.floor(n / 12) + '/' + (n % 12);
    },

    init() {
        if (!document.getElementById('gaji-root') || !auth.isAdmin()) return;
        this.periode = this.periode || new Date().toISOString().slice(0, 7);
        this.muat();
    },

    async muat() {
        const root = document.getElementById('gaji-root');
        root.innerHTML = '<p style="padding:2rem;text-align:center;"><i class="fas fa-circle-notch fa-spin"></i> Memuat Master Gaji…</p>';
        const res = await api.request('getMasterGaji', { periode: this.periode, ...api._slipAuth() });
        if (!res.success) { root.textContent = res.error || 'Gagal memuat Master Gaji'; return; }
        this.data = res.data.map(k => ({ ...k, isian: k.isian || this.awal(k) }))
            .sort((a, b) => tukin.peringkat(a) - tukin.peringkat(b) || a.nik.localeCompare(b.nik));
        this.render();
    },

    daftar() { return this.data.filter(k => k.statusPekerjaan === this.kat); },

    tabel(cetak) {
        const rp = tukin.rp, esc = tukin.esc;
        const inp = (k, f) => cetak ? rp(f === 'pensiun' ? this.hitung(k).pensiun : k.isian[f])
            : `<input type="text" inputmode="decimal" data-id="${k.id}" data-f="${f}" value="${tukin.isi(k.isian[f])}" ${f === 'pensiun' ? `placeholder="${rp(this.hitung(k).auto)}"` : ''}>`;
        const sel = (k, f) => `<td class="n" ${cetak ? '' : `data-c="${k.id}-${f}"`}>${rp(this.hitung(k)[f])}</td>`;
        const total = f => this.daftar().reduce((n, k) => n + (this.hitung(k)[f] ?? k.isian[f]), 0);
        const kol = ['lama', 'kinerja', 'jabatanT', 'perumahan', 'air'];
        return `<table class="${cetak ? 'tk' : 'tkm mg'}"><thead><tr><th>No</th>${cetak ? '<th>Nama</th><th>Wilayah</th><th>NIK</th><th>Gol</th><th>Status</th><th>Masa Kerja</th>' : '<th>Karyawan</th>'}<th>Gaji Pokok Baru</th>
            ${this.ISIAN.map(i => `<th>${i[1]}</th>`).join('')}<th>Keluarga</th><th>Pensiun</th><th>Jumlah Rp</th><th>Pajak</th></tr></thead><tbody>
        ${this.daftar().map((k, i) => `<tr data-cari="${esc((k.nama + ' ' + k.jabatan + ' ' + k.nik).toLowerCase())}"><td>${i + 1}</td>${cetak
            ? `<td><b>${esc(k.nama)}</b><br><small>${esc(k.jabatan)}</small></td><td>${esc(k.unitWilayah)}</td><td>${esc(k.nik || '-')}</td><td>${esc(k.golongan || '-')}</td><td>${esc(k.statusPernikahan || '-')}</td><td>${this.masaKerja(k)}</td>`
            : `<td class="nm"><b>${esc(k.nama)}</b><small>${esc(k.jabatan || '-')}</small><small>${esc(k.unitWilayah || '-')} · NIK ${esc(k.nik || '-')}</small><small>Gol ${esc(k.golongan || '-')} · ${esc(k.statusPernikahan || '-')} · MK ${this.masaKerja(k)}</small></td>`}
            ${sel(k, 'baru')}${kol.map(f => `<td class="n">${inp(k, f)}</td>`).join('')}${sel(k, 'keluarga')}<td class="n">${inp(k, 'pensiun')}</td>${sel(k, 'jumlah')}<td class="n">${inp(k, 'pajak')}</td></tr>`).join('')}
        </tbody><tfoot><tr><th colspan="${cetak ? 7 : 2}">JUMLAH</th>${['baru', ...kol, 'keluarga', 'pensiun', 'jumlah', 'pajak'].map(f => `<th class="n" data-s="${f}">${rp(total(f))}</th>`).join('')}</tr></tfoot></table>`;
    },

    judul() { return `<div style="text-align:center;font-weight:700;margin-bottom:8px;">DAFTAR MASTER GAJI ${this.kat.toUpperCase()}<br>PT TIRTA AGUNG AMUNTAI (Perseroda)<br><small>${tukin.bulan.call(this)}</small></div>`; },

    // Isi otomatis dari Excel contoh: kolom C=Nama, G=NIK, L..P isian, R=Pensiun (Direktur), T=Pajak.
    async impor(file) {
        if (!window.XLSX) await new Promise((ok, no) => {
            const s = document.createElement('script');
            s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
            s.onload = ok; s.onerror = () => no(new Error('Gagal memuat pembaca Excel'));
            document.head.appendChild(s);
        });
        const wb = XLSX.read(await file.arrayBuffer());
        const baris = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 'A', raw: true });
        const rapi = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        let n = 0;
        this.data.forEach(k => {
            const r = baris.find(x => (rapi(k.nik) && rapi(x.G) === rapi(k.nik)) || rapi(x.C) === rapi(k.nama));
            if (!r) return;
            const a = v => Number(v) || 0, dir = tukin.peringkat(k) === 0;
            k.isian = { lama: a(dir ? r.K : r.L), kinerja: a(r.M), jabatanT: a(r.N), perumahan: a(r.O), air: a(r.P), pajak: a(r.T), pensiun: dir ? a(r.R) : null };
            n++;
        });
        this.render();
        toast.success(`${n} dari ${this.data.length} karyawan terisi. Periksa lalu Simpan.`);
    },

    render() {
        const root = document.getElementById('gaji-root');
        root.innerHTML = `<style>${tukin.gayaLayar}${tukin.css}.tkm tfoot th{position:static}
            /* Halaman tidak boleh melebar: hanya kotak tabel yang bergeser bila layar sempit. */
            .main-content:has(#page-master-gaji.active),#page-master-gaji,#gaji-root,#gaji-root .tkw,#gaji-root .tkscroll{min-width:0;max-width:100%}
            #gaji-root .tkscroll{max-height:65vh}
            .mg{font-size:.72rem}.mg th{white-space:normal;vertical-align:bottom;padding:8px 4px;letter-spacing:0}.mg td{padding:6px 4px}
            .mg td.n,.mg tfoot th.n{text-align:right;white-space:nowrap}
            #gaji-root .mg input{width:100%;min-width:100px;text-align:right;padding:6px 5px;border-radius:8px;-moz-appearance:textfield;appearance:textfield}
            .mg input::-webkit-inner-spin-button{display:none}
            .mg td.nm{min-width:150px;max-width:210px}
            .mg td:nth-child(2),.mg thead th:nth-child(2){position:sticky;left:0;background:var(--card-bg,#fff);z-index:1}
            .mg thead th{z-index:2}.mg thead th:nth-child(2){z-index:3}</style><div class="tkw">
            <div class="tkbar"><div class="tktab">${tukin.KATEGORI.map(c => `<button type="button" data-a="${c}" class="${c === this.kat ? 'on' : ''}">${c}</button>`).join('')}</div>
                <input type="month" value="${this.periode}"><input type="search" placeholder="Cari nama, jabatan, NIK…" style="flex:1;min-width:160px;">
                <label class="tkbtn"><i class="fas fa-file-excel"></i> Impor Excel<input type="file" accept=".xlsx,.xls" hidden></label>
                <button type="button" class="tkbtn" data-a="cetak"><i class="fas fa-print"></i> Cetak</button>
                <button type="button" class="tkbtn on" data-a="simpan"><i class="fas fa-save"></i> Simpan</button></div>
            <div class="tkscroll">${this.tabel(false)}</div>${tukin.ttd.call(Object.assign(Object.create(tukin), { data: this.data }))}</div>`;
        root.querySelector('input[type=month]').onchange = e => { if (e.target.value) { this.periode = e.target.value; this.muat(); } };
        root.querySelector('input[type=file]').onchange = e => { if (e.target.files[0]) this.impor(e.target.files[0]).catch(err => toast.error(err.message)); };
        root.oninput = e => {
            if (e.target.type === 'search') {
                const q = e.target.value.toLowerCase();
                root.querySelectorAll('[data-cari]').forEach(tr => { tr.style.display = tr.dataset.cari.includes(q) ? '' : 'none'; });
                return;
            }
            const { id, f } = e.target.dataset;
            if (!f) return;
            const k = this.data.find(x => x.id === id);
            k.isian[f] = f === 'pensiun' && e.target.value === '' ? null : tukin.angka(e.target.value);
            const h = this.hitung(k);
            ['baru', 'keluarga', 'jumlah'].forEach(c => { root.querySelector(`[data-c="${id}-${c}"]`).textContent = tukin.rp(h[c]); });
            const p = root.querySelector(`[data-id="${id}"][data-f="pensiun"]`);
            p.placeholder = tukin.rp(h.auto);
            root.querySelectorAll('[data-s]').forEach(th => { th.textContent = tukin.rp(this.daftar().reduce((n, x) => n + (this.hitung(x)[th.dataset.s] ?? x.isian[th.dataset.s]), 0)); });
        };
        root.onfocusout = e => { if (e.target.dataset.f && e.target.value !== '') e.target.value = tukin.rp(tukin.angka(e.target.value)); };
        root.onclick = async e => {
            const b = e.target.closest('button[data-a]');
            if (!b) return;
            const a = b.dataset.a;
            if (tukin.KATEGORI.includes(a)) { this.kat = a; this.render(); }
            else if (a === 'cetak') {
                const w = window.open('', '_blank');
                if (!w) return toast.error('Izinkan pop-up untuk mencetak');
                w.document.write(`<html><head><title>Master Gaji ${this.periode}</title><style>@page{size:A4 landscape;margin:6mm}body{font-family:Arial}${tukin.css}.tk{font-size:8px}.tk th,.tk td{padding:2px}</style></head><body>${this.judul()}${this.tabel(true)}${tukin.ttd.call(Object.assign(Object.create(tukin), { data: this.data }))}</body></html>`);
                w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
            } else {
                b.disabled = true; b.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Menyimpan…';
                const res = await api.request('saveMasterGaji', { periode: this.periode, rows: this.daftar().map(k => ({ id: k.id, isian: k.isian })), ...api._slipAuth() });
                res.success ? toast.success('Master Gaji disimpan') : toast.error(res.error || 'Gagal menyimpan');
                b.disabled = false; b.innerHTML = '<i class="fas fa-save"></i> Simpan';
            }
        };
    }
};
window.masterGaji = masterGaji;

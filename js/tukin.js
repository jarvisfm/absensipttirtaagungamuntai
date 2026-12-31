// Menu Admin "Tukin": daftar penerima tunjangan kinerja.
const tukin = {
    KATEGORI: ['Karyawan Tetap', 'Tenaga Kontrak', 'Outsourcing'],
    data: [], kat: 'Karyawan Tetap', periode: '',

    esc: v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    rp: n => Math.round(n || 0).toLocaleString('id-ID'),
    jab: k => String(k.jabatan || '').toLowerCase(),
    peringkat(k) {
        const j = this.jab(k), r = String(k.role).toLowerCase();
        if (r === 'direktur' || /^direktur/.test(j)) return 0;
        if (/kepala\s+(spi|bagian)/.test(j)) return 1;
        if (/^(manajer|manager)/.test(j) || r === 'manajer') return 2;
        if (/asisten\s+mana|asmen|auditor/.test(j) || r === 'asmen') return 3;
        return 4;
    },
    nilai: k => k.banyaknya - (k.absen === null ? k.auto : k.absen) - k.potongan,

    init() {
        const root = document.getElementById('tukin-root');
        if (!root || !auth.isAdmin()) return;
        this.periode = this.periode || new Date().toISOString().slice(0, 7);
        this.muat();
    },

    // Potongan absensi otomatis, memakai tarif & aturan "Estimasi Potongan" (session-status.js).
    async potonganOtomatis() {
        const [th, bl] = this.periode.split('-').map(Number);
        const dari = this.periode + '-01', sampai = this.periode + '-' + new Date(th, bl, 0).getDate();
        const [att, izin, set] = await Promise.all([api.getAttendanceReports(dari, sampai), api.getAllIzin(), api.getSettings()]);
        if (!att.success || !izin.success) throw new Error('Gagal memuat absensi/izin');
        const cfg = await getShiftTypesConfigFull(set);
        const cek = d => String(d).startsWith(this.periode);
        this.data.forEach(k => {
            let rows = att.data.filter(r => String(r.userId) === k.id && cek(r.date));
            rows = PotonganAbsensi.tandaiTerlewat(PotonganAbsensi.tandaiPulangTRD(rows), cfg);
            const hit = PotonganAbsensi.sesuaikanTRD(k, {
                terlambat: hitungTerlambatSesi(cfg, rows, false) || 0,
                tidakHadir: rows.reduce((n, r) => n + ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].filter(f => r[f] === 'Tidak Hadir').length, 0),
                keluarKantor: PotonganAbsensi.sesiKeluarKantor(rows, cek),
                izinLebih: PotonganAbsensi.izinLebih(izin.data, k.id, k.kuotaIzin, cek)
            }, rows, cek, cfg);
            const t = PotonganAbsensi.TARIF[PotonganAbsensi.kategori(k)];
            const kali = (PotonganAbsensi.POTONGAN_HITUNG_TERLAMBAT ? hit.terlambat || 0 : 0) + (hit.tidakHadir || 0) + (hit.keluarKantor || 0);
            k.auto = t ? kali * t.kali + (hit.izinLebih || 0) * t.hari : 0;
        });
    },

    async muat() {
        const root = document.getElementById('tukin-root');
        root.innerHTML = '<p style="padding:2rem;text-align:center;"><i class="fas fa-circle-notch fa-spin"></i> Memuat data Tukin…</p>';
        const res = await api.request('getTukin', { periode: this.periode, ...api._slipAuth() });
        if (!res.success) { root.textContent = res.error || 'Gagal memuat Tukin'; return; }
        const awal = [7800000, 5300000, 5300000, 3050000, 0];
        this.data = res.data.map(k => ({ ...k, auto: 0, banyaknya: k.banyaknya === null ? awal[this.peringkat(k)] : k.banyaknya }))
            .sort((a, b) => this.peringkat(a) - this.peringkat(b) || a.nik.localeCompare(b.nik));
        let galat = '';
        try { await this.potonganOtomatis(); } catch (e) { console.error(e); galat = 'Potongan absen otomatis gagal dihitung. Isi manual atau muat ulang.'; }
        this.render(galat);
    },

    daftar() { return this.data.filter(k => k.statusPekerjaan === this.kat); },
    bulan() { return new Date(this.periode + '-01').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }); },

    terbilang(n) {
        const s = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
        const t = x => x < 12 ? s[x] : x < 20 ? t(x - 10) + ' belas' : x < 100 ? t(Math.floor(x / 10)) + ' puluh ' + t(x % 10)
            : x < 200 ? 'seratus ' + t(x - 100) : x < 1000 ? t(Math.floor(x / 100)) + ' ratus ' + t(x % 100)
            : x < 2000 ? 'seribu ' + t(x - 1000) : x < 1e6 ? t(Math.floor(x / 1000)) + ' ribu ' + t(x % 1000)
            : x < 1e9 ? t(Math.floor(x / 1e6)) + ' juta ' + t(x % 1e6) : t(Math.floor(x / 1e9)) + ' miliar ' + t(x % 1e9);
        return ((n < 0 ? 'minus ' : '') + (t(Math.abs(Math.round(n))) || 'nol') + ' rupiah').replace(/\s+/g, ' ').toUpperCase();
    },

    tabel(cetak) {
        const list = this.daftar();
        const isi = (k, f) => cetak ? this.rp(f === 'absen' && k.absen === null ? k.auto : k[f])
            : `<input type="number" min="0" data-id="${k.id}" data-f="${f}" value="${k[f] === null ? '' : k[f]}" ${f === 'absen' ? `placeholder="${k.auto}" title="Kosongkan untuk otomatis"` : ''} style="width:105px;text-align:right;padding:4px;">`;
        return `<table class="tk"><thead><tr><th>No</th><th>Nama</th><th>Jabatan</th><th>NIK</th><th>Wilayah</th><th>Banyaknya</th><th>Absen</th><th>Potongan Lainnya</th><th>Diterima</th><th style="min-width:150px">Tanda Tangan</th></tr></thead><tbody>
        ${list.map((k, i) => `<tr><td>${i + 1}</td><td>${this.esc(k.nama)}</td><td>${this.esc(k.jabatan)}</td><td>${this.esc(k.nik || '-')}</td><td>${this.esc(k.unitWilayah)}</td>
            <td class="n">${isi(k, 'banyaknya')}</td><td class="n">${isi(k, 'absen')}</td><td class="n">${isi(k, 'potongan')}</td><td class="n" data-t="${k.id}"><b>Rp ${this.rp(this.nilai(k))}</b></td>
            <td style="padding-left:${i % 2 ? 80 : 8}px">${i + 1} ..............</td></tr>`).join('') || '<tr><td colspan="10">Belum ada karyawan di kategori ini.</td></tr>'}
        </tbody><tbody id="${cetak ? '' : 'tk-jumlah'}">${this.jumlah()}</tbody></table>`;
    },

    jumlah() {
        const l = this.daftar(), sum = f => l.reduce((n, k) => n + f(k), 0), total = sum(k => this.nilai(k));
        return `<tr><th colspan="5">JUMLAH</th><th class="n">${this.rp(sum(k => k.banyaknya))}</th><th class="n">${this.rp(sum(k => k.absen === null ? k.auto : k.absen))}</th><th class="n">${this.rp(sum(k => k.potongan))}</th><th class="n">Rp ${this.rp(total)}</th><th></th></tr>
            <tr><td colspan="10"><i>Terbilang: ${this.terbilang(total)}</i></td></tr>`;
    },

    ttd() {
        const cari = re => this.data.find(k => re.test(this.jab(k)));
        const orang = [
            ['Menyetujui,', 'Direktur', this.data.find(k => this.peringkat(k) === 0)],
            ['Mengetahui,', 'Manajer Keuangan', cari(/^(manajer|manager) keuangan/)],
            ['Diperiksa Oleh :', 'Manajer Umum dan Kepegawaian', cari(/^(manajer|manager) umum/)],
            ['Dibuat Oleh :', 'Asisten Manajer Kepegawaian', cari(/(asisten (manajer|manager)|asmen).*kepegawaian/)]
        ];
        return `<div style="display:flex;text-align:center;margin-top:24px;font-size:12px;page-break-inside:avoid;">${orang.map(([a, j, k], i) =>
            `<div style="flex:1">${a}<br>${j}<div style="height:60px"></div><b><u>${this.esc(k ? k.nama : '........................')}</u></b><br>${i && k ? 'NIK. ' + this.esc(k.nik) : '&nbsp;'}</div>`).join('')}</div>`;
    },

    judul() { return `<div style="text-align:center;font-weight:700;margin-bottom:8px;">DAFTAR PENERIMA TUNJANGAN KINERJA ${this.kat.toUpperCase()}<br>PT TIRTA AGUNG AMUNTAI (Perseroda)<br><small>${this.bulan()}</small></div>`; },
    css: '.tk{width:100%;border-collapse:collapse;font-size:12px}.tk th,.tk td{border:1px solid #cbd5e1;padding:5px 6px}.tk .n{text-align:right;white-space:nowrap}',

    render(galat) {
        const root = document.getElementById('tukin-root');
        const btn = (a, t, aktif) => `<button type="button" data-a="${a}" style="padding:8px 14px;border-radius:8px;cursor:pointer;border:1px solid var(--border-color);${aktif ? 'background:var(--color-primary);color:#fff;font-weight:600;' : 'background:var(--card-bg,#fff);'}">${t}</button>`;
        root.innerHTML = `<style>${this.css}</style><div style="background:var(--card-bg,#fff);border-radius:16px;padding:1rem;">
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
                <input type="month" value="${this.periode}" style="padding:7px;">
                ${this.KATEGORI.map(c => btn(c, c, c === this.kat)).join('')}
                <span style="flex:1"></span>${btn('auto', 'Absen Otomatis')}${btn('cetak', '<i class="fas fa-print"></i> Cetak')}${btn('simpan', 'Simpan', true)}
            </div>${galat ? `<p style="color:#b91c1c;">${galat}</p>` : ''}
            ${this.judul()}<div style="overflow:auto;">${this.tabel(false)}</div>${this.ttd()}</div>`;
        root.querySelector('input[type=month]').onchange = e => { if (e.target.value) { this.periode = e.target.value; this.muat(); } };
        root.oninput = e => {
            const { id, f } = e.target.dataset;
            if (!f) return;
            const k = this.data.find(x => x.id === id);
            k[f] = f === 'absen' && e.target.value === '' ? null : Number(e.target.value) || 0;
            root.querySelector(`[data-t="${id}"]`).innerHTML = `<b>Rp ${this.rp(this.nilai(k))}</b>`;
            root.querySelector('#tk-jumlah').innerHTML = this.jumlah();
        };
        root.onclick = async e => {
            const b = e.target.closest('button[data-a]');
            if (!b) return;
            const a = b.dataset.a;
            if (this.KATEGORI.includes(a)) { this.kat = a; this.render(); }
            else if (a === 'auto') { this.daftar().forEach(k => { k.absen = null; }); this.render(); }
            else if (a === 'cetak') {
                const w = window.open('', '_blank');
                if (!w) return toast.error('Izinkan pop-up untuk mencetak');
                w.document.write(`<html><head><title>Tukin ${this.periode}</title><style>@page{size:landscape;margin:10mm}body{font-family:Arial}${this.css}</style></head><body>${this.judul()}${this.tabel(true)}${this.ttd()}</body></html>`);
                w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
            } else {
                b.disabled = true; b.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Menyimpan…';
                const res = await api.request('saveTukin', { periode: this.periode, rows: this.daftar().map(k => ({ id: k.id, banyaknya: k.banyaknya, absen: k.absen, potongan: k.potongan })), ...api._slipAuth() });
                res.success ? toast.success('Tukin disimpan') : toast.error(res.error || 'Gagal menyimpan');
                b.disabled = false; b.textContent = 'Simpan';
            }
        };
    }
};
window.tukin = tukin;

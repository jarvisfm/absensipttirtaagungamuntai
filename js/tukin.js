// Menu Admin "Tukin": daftar penerima tunjangan kinerja.
const tukin = {
    KATEGORI: ['Karyawan Tetap', 'Tenaga Kontrak', 'Outsourcing'],
    data: [], kat: 'Karyawan Tetap', periode: '',

    esc: v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    rp: n => Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    angka: t => Number(String(t).replace(/[^\d,-]/g, '').replace(',', '.')) || 0, // "1.000.000,50" -> 1000000.5
    isi(n) { return n === null || n === undefined ? '' : this.rp(n); },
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

    // Kolom Absen = angka "Estimasi Potongan" di Rekap Absensi. Dihitung dengan fungsi Rekap itu sendiri,
    // pada salinan terpisah supaya filter & data halaman Rekap tidak berubah.
    async potonganOtomatis() {
        const r = Object.create(adminReports);
        r.filters = { ...adminReports.filters, attendance: { month: this.periode, name: '', bagian: '', jadwal: '', unitWilayah: '', dateFrom: '', dateTo: '' } };
        r._attendanceMonthDefaulted = true;
        r._jadwalWajibKey = '';
        r._jadwalWajib = null;
        r.renderAttendanceReports = () => {};
        await r.loadData();
        await r._muatJadwalWajib();
        r.kuotaServer = {};
        this.data.forEach(k => { r.kuotaServer[k.id] = { izin: { kuota: k.kuotaIzin } }; });
        const month = this.periode, idx = r._attendanceIndex(), kotak = document.createElement('div');
        (r.rawEmployees || []).forEach(emp => {
            const k = this.data.find(x => x.id === String(emp.id));
            if (!k) return;
            let rows = [...(idx.get(String(emp.id)) || [])];
            rows = PotonganAbsensi.tandaiTerlewat(PotonganAbsensi.tandaiPulangTRD(rows), r.shiftTypesConfigFull);
            rows = r._applyAttendanceDateFilters(rows, month, '', '');
            const telat = hitungTerlambatSesi(r.shiftTypesConfigFull, rows, false)
                ?? (rows.filter(x => ['terlambat', 'late'].includes(String(x.status || '').toLowerCase())).length + countBreakSessionsVeryLate(r.shiftTypesConfigFull, rows));
            let alpa = 0;
            rows.forEach(x => ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].forEach(f => { if (x[f] === 'Tidak Hadir') alpa++; }));
            rows = [...rows, ...r._buildPendingIzinRowsForEmployee(emp.id, month)];
            const kosong = r._buildTidakHadirRowsForEmployee(emp, rows, month, '', '');
            alpa += kosong.filter(x => !x._belumAbsen).length;
            rows = [...rows, ...kosong, ...r._buildTanggalMerahRowsForEmployee(emp, rows, month, '', '')];
            kotak.innerHTML = r._potonganBadgeHtml(emp, month, '', '', telat, alpa, rows);
            const m = kotak.textContent.match(/Rp\s*([\d.]+)/);
            k.auto = m ? Number(m[1].replace(/\./g, '')) : 0;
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

    // Tabel cetak (dengan kolom tanda tangan).
    tabel() {
        const v = k => k.absen === null ? k.auto : k.absen;
        return `<table class="tk"><thead><tr><th>No</th><th>Nama</th><th>Jabatan</th><th>NIK</th><th>Wilayah</th><th>Banyaknya</th><th>Absen</th><th>Potongan Lainnya</th><th>Diterima</th><th style="min-width:150px">Tanda Tangan</th></tr></thead><tbody>
        ${this.daftar().map((k, i) => `<tr><td>${i + 1}</td><td>${this.esc(k.nama)}</td><td>${this.esc(k.jabatan)}</td><td>${this.esc(k.nik || '-')}</td><td>${this.esc(k.unitWilayah)}</td><td class="n">${this.rp(k.banyaknya)}</td><td class="n">${this.rp(v(k))}</td><td class="n">${this.rp(k.potongan)}</td><td class="n"><b>Rp ${this.rp(this.nilai(k))}</b></td><td style="padding-left:${i % 2 ? 80 : 8}px">${i + 1} ..............</td></tr>`).join('')}
        </tbody><tbody>${this.jumlah()}</tbody></table>`;
    },

    ringkasan() {
        const l = this.daftar(), sum = f => l.reduce((n, k) => n + f(k), 0), total = sum(k => this.nilai(k));
        return [['fa-users', 'Karyawan', l.length], ['fa-wallet', 'Total Banyaknya', 'Rp ' + this.rp(sum(k => k.banyaknya))],
            ['fa-minus-circle', 'Total Potongan', 'Rp ' + this.rp(sum(k => k.banyaknya) - total)], ['fa-hand-holding-usd', 'Total Diterima', 'Rp ' + this.rp(total)]]
            .map(([ic, t, v]) => `<div class="tkc"><i class="fas ${ic}"></i><div><small>${t}</small><b>${v}</b></div></div>`).join('')
            + `<p class="tkb">Terbilang: ${this.terbilang(total)}</p>`;
    },

    layar() {
        const inp = (k, f) => `<input type="text" inputmode="decimal" data-id="${k.id}" data-f="${f}" value="${this.isi(k[f])}" ${f === 'absen' ? `placeholder="${this.rp(k.auto)}" title="Otomatis dari estimasi potongan. Isi untuk mengubah, kosongkan untuk kembali otomatis."` : ''}>`;
        return `<table class="tkm"><thead><tr><th>No</th><th>Karyawan</th><th>Wilayah</th><th>Banyaknya</th><th>Absen</th><th>Potongan Lainnya</th><th>Diterima</th></tr></thead><tbody>
        ${this.daftar().map((k, i) => `<tr data-cari="${this.esc((k.nama + ' ' + k.jabatan + ' ' + k.nik).toLowerCase())}"><td>${i + 1}</td>
            <td><b>${this.esc(k.nama)}</b><small>${this.esc(k.jabatan || '-')} · NIK ${this.esc(k.nik || '-')}</small></td><td>${this.esc(k.unitWilayah || '-')}</td>
            <td>${inp(k, 'banyaknya')}</td><td>${inp(k, 'absen')}</td><td>${inp(k, 'potongan')}</td><td class="tkt" data-t="${k.id}">Rp ${this.rp(this.nilai(k))}</td></tr>`).join('') || '<tr><td colspan="7" style="text-align:center;padding:2rem;">Belum ada karyawan di kategori ini.</td></tr>'}
        </tbody></table>`;
    },

    gayaLayar: `.tkw{background:var(--card-bg,#fff);border-radius:16px;padding:16px;box-shadow:0 4px 20px rgba(15,23,42,.06)}
        .tkbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px}
        .tkw input{border:1px solid var(--border-color);border-radius:10px;padding:8px 10px;font:inherit;background:var(--card-bg,#fff);color:inherit}
        .tkw input:focus{outline:none;border-color:var(--color-primary);box-shadow:0 0 0 3px rgba(245,158,11,.18)}
        .tktab{display:flex;gap:4px;padding:4px;border-radius:12px;background:rgba(148,163,184,.14)}
        .tktab button,.tkbtn{border:0;border-radius:9px;padding:8px 14px;cursor:pointer;background:transparent;color:inherit;font:inherit}
        .tktab button.on,.tkbtn.on{background:var(--color-primary);color:#fff;font-weight:600}
        .tkbtn{border:1px solid var(--border-color)}
        .tksum{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:14px}
        .tkc{display:flex;gap:12px;align-items:center;border:1px solid var(--border-color);border-radius:14px;padding:12px}
        .tkc i{width:38px;height:38px;border-radius:11px;display:flex;align-items:center;justify-content:center;background:rgba(245,158,11,.14);color:#D97706}
        .tkc small,.tkm small{display:block;color:var(--text-muted);font-size:.72rem}
        .tkb{grid-column:1/-1;margin:0;font-size:.72rem;font-style:italic;color:var(--text-muted)}
        .tkscroll{overflow:auto;max-height:60vh;border:1px solid var(--border-color);border-radius:14px}
        .tkm{width:100%;border-collapse:collapse;font-size:.82rem}
        .tkm th{position:sticky;top:0;background:var(--card-bg,#fff);text-align:left;font-size:.68rem;letter-spacing:.5px;text-transform:uppercase;color:var(--text-muted);padding:11px 10px;border-bottom:1px solid var(--border-color);white-space:nowrap}
        .tkm td{padding:9px 10px;border-bottom:1px solid var(--border-color)}
        .tkm tbody tr:hover{background:rgba(245,158,11,.07)}
        .tkm input{width:140px;text-align:right}
        .tkt{font-weight:700;white-space:nowrap;text-align:right}`,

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
        root.innerHTML = `<style>${this.gayaLayar}${this.css}</style><div class="tkw">
            <div class="tkbar">
                <div class="tktab">${this.KATEGORI.map(c => `<button type="button" data-a="${c}" class="${c === this.kat ? 'on' : ''}">${c}</button>`).join('')}</div>
                <input type="month" value="${this.periode}">
                <input type="search" placeholder="Cari nama, jabatan, NIK…" style="flex:1;min-width:180px;">
                <button type="button" class="tkbtn" data-a="cetak"><i class="fas fa-print"></i> Cetak</button>
                <button type="button" class="tkbtn on" data-a="simpan"><i class="fas fa-save"></i> Simpan</button>
            </div>${galat ? `<p style="color:#b91c1c;">${galat}</p>` : ''}
            <div class="tksum">${this.ringkasan()}</div>
            <div class="tkscroll">${this.layar()}</div>${this.ttd()}</div>`;
        root.querySelector('input[type=month]').onchange = e => { if (e.target.value) { this.periode = e.target.value; this.muat(); } };
        root.oninput = e => {
            if (e.target.type === 'search') {
                const q = e.target.value.toLowerCase();
                root.querySelectorAll('[data-cari]').forEach(tr => { tr.style.display = tr.dataset.cari.includes(q) ? '' : 'none'; });
                return;
            }
            const { id, f } = e.target.dataset;
            if (!f) return;
            const k = this.data.find(x => x.id === id);
            k[f] = f === 'absen' && e.target.value === '' ? null : this.angka(e.target.value);
            root.querySelector(`[data-t="${id}"]`).textContent = 'Rp ' + this.rp(this.nilai(k));
            root.querySelector('.tksum').innerHTML = this.ringkasan();
        };
        root.onfocusout = e => { if (e.target.dataset.f && e.target.value !== '') e.target.value = this.rp(this.angka(e.target.value)); };
        root.onclick = async e => {
            const b = e.target.closest('button[data-a]');
            if (!b) return;
            const a = b.dataset.a;
            if (this.KATEGORI.includes(a)) { this.kat = a; this.render(); }
            else if (a === 'cetak') {
                const w = window.open('', '_blank');
                if (!w) return toast.error('Izinkan pop-up untuk mencetak');
                w.document.write(`<html><head><title>Tukin ${this.periode}</title><style>@page{size:landscape;margin:10mm}body{font-family:Arial}${this.css}</style></head><body>${this.judul()}${this.tabel()}${this.ttd()}</body></html>`);
                w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
            } else {
                b.disabled = true; b.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Menyimpan…';
                const res = await api.request('saveTukin', { periode: this.periode, rows: this.daftar().map(k => ({ id: k.id, banyaknya: k.banyaknya, absen: k.absen, potongan: k.potongan })), ...api._slipAuth() });
                res.success ? toast.success('Tukin disimpan') : toast.error(res.error || 'Gagal menyimpan');
                b.disabled = false; b.innerHTML = '<i class="fas fa-save"></i> Simpan';
            }
        };
    }
};
window.tukin = tukin;

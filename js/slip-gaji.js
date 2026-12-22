/**
 * Portal Karyawan - Slip Gaji (satu halaman untuk Admin & Karyawan)
 * PT. Tirta Agung Amuntai
 *
 * ADMIN   : Import Excel -> lihat Gaji Penerimaan / Gaji Potongan ->
 *           Print & Kirim (kirim = slip muncul di menu Slip Gaji karyawan,
 *           TIDAK lewat email).
 * KARYAWAN: hanya melihat/mencetak slip miliknya yang sudah dikirim admin.
 *
 * Backend: SlipGaji.gs. Format file Excel: lihat parseWorkbook() di bawah
 * (sama dengan contoh excel_cth.xlsx dari aplikasi SiGaji).
 */
const slipGaji = {
    // ====== Pengaturan tampilan slip (ubah di sini kalau perlu) ======
    COMPANY_NAME: 'PT. TIRTA AGUNG AMUNTAI',
    COMPANY_SUB: '(Perseroda)',
    SLIP_TITLE: 'SLIP GAJI KARYAWAN',
    JABATAN_TTD: 'Asisten Manajer Kepegawaian',
    KOTA: 'Amuntai',

    BULAN: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],

    isAdminView: false,
    tab: 'import',
    periods: [],
    periode: '',
    rows: [],
    employees: [],
    ttdMap: {},   // tanda tangan penandatangan per periode (data URL PNG) - lihat openTtd()
    parsed: null,
    busy: false,

    // ---------- util ----------
    _e(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    rp(n) { return 'Rp. ' + (Math.round(Number(n) || 0)).toLocaleString('id-ID'); },
    namaBulan(b) { return this.BULAN[(Number(b) || 1) - 1] || ''; },
    blth(r) { return String(r.bulan).padStart(2, '0') + '/' + r.tahun; },
    periodeLabel(p) { return this.namaBulan(p.bulan) + ' ' + p.tahun; },
    _root() { return document.getElementById('slip-gaji-root'); },

    _ensureXlsxLib() {
        if (typeof XLSX !== 'undefined') return Promise.resolve();
        if (this._xlsxPromise) return this._xlsxPromise;
        this._xlsxPromise = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
            s.onload = () => resolve();
            s.onerror = () => { this._xlsxPromise = null; reject(new Error('Gagal memuat pustaka Excel')); };
            document.head.appendChild(s);
        });
        return this._xlsxPromise;
    },

    // ---------- init ----------
    async init() {
        const root = this._root();
        if (!root) return;
        this.isAdminView = !!(window.auth && auth.isAdmin());
        this.rows = [];
        this.parsed = null;
        if (this.isAdminView) {
            this.tab = 'import';
            await this.loadPeriods();
            this.renderAdmin();
        } else {
            this.renderKaryawanLoading();
            await this.loadSaya();
        }
    },

    // =====================================================================
    //  KARYAWAN
    // =====================================================================
    renderKaryawanLoading() {
        this._root().innerHTML = `
            <div class="sg-hero"><div class="sg-hero-ic"><i class="fas fa-file-invoice-dollar"></i></div>
            <div><h2>Slip Gaji</h2><p>Slip gaji Anda yang sudah dikirim oleh admin.</p></div></div>
            <div class="sg-card"><i class="fas fa-spinner fa-spin"></i> Memuat slip gaji...</div>`;
    },

    async loadSaya() {
        let list = [], err = '';
        try {
            const res = await api.getSlipGajiSaya();
            if (res && res.success) { list = res.data || []; this.ttdMap = res.ttdMap || {}; }
            else err = (res && res.error) || 'Gagal memuat slip gaji';
        } catch (e) {
            console.error('Gagal memuat slip gaji:', e);
            err = 'Gagal memuat slip gaji';
        }
        this.rows = list;
        // Karyawan Outsourcing: slip format Koperasi (slipOut) - kosong untuk karyawan lain
        const outList = await slipOut.loadSaya();
        const outItems = slipOut.itemsHtml();
        const items = outItems + list.map(r => `
            <div class="sg-month">
                <div class="sg-month-ic"><i class="fas fa-file-invoice-dollar"></i></div>
                <div class="sg-month-txt">
                    <b>${this._e(this.namaBulan(r.bulan))} ${this._e(r.tahun)}</b>
                </div>
                <button type="button" class="sg-btn sg-btn-primary" onclick="slipGaji.openSlip('${this._e(r.id)}')">
                    <i class="fas fa-eye"></i> Lihat
                </button>
            </div>`).join('');
        this._root().innerHTML = `
            <div class="sg-hero"><div class="sg-hero-ic"><i class="fas fa-file-invoice-dollar"></i></div>
            <div><h2>Slip Gaji</h2><p>Slip gaji Anda yang sudah dikirim oleh admin.</p></div></div>
            ${err ? `<div class="sg-alert sg-alert-err"><i class="fas fa-triangle-exclamation"></i> ${this._e(err)}</div>` : ''}
            <div class="sg-card">
                ${items || (err ? '' : '<div class="sg-empty"><i class="fas fa-inbox"></i><p>Belum ada slip gaji yang dikirim untuk Anda.</p></div>')}
            </div>`;
    },

    // =====================================================================
    //  ADMIN - kerangka & tab
    // =====================================================================
    async loadPeriods(keep) {
        try {
            const res = await api.getSlipGajiPeriode();
            this.periods = (res && res.success && res.data) || [];
        } catch (e) {
            console.error('Gagal memuat periode:', e);
            this.periods = [];
        }
        const want = keep || this.periode;
        this.periode = this.periods.some(p => p.periode === want) ? want : (this.periods[0] ? this.periods[0].periode : '');
    },

    async loadRows() {
        this.rows = [];
        if (!this.periode) return;
        try {
            const res = await api.getSlipGajiList(this.periode);
            if (res && res.success) { this.rows = res.data || []; this.ttdMap[this.periode] = res.ttd || ''; }
            else toast.error(this._e((res && res.error) || 'Gagal memuat data slip gaji'));
        } catch (e) {
            console.error('Gagal memuat data slip:', e);
            toast.error('Gagal memuat data slip gaji');
        }
    },

    renderAdmin() {
        const root = this._root();
        const tabs = [
            ['import', 'fa-file-import', 'Import Data'],
            ['penerimaan', 'fa-money-bill-wave', 'Gaji Penerimaan'],
            ['potongan', 'fa-scissors', 'Gaji Potongan'],
            ['kirim', 'fa-paper-plane', 'Print & Kirim'],
            ['outsourcing', 'fa-handshake', 'Slip Outsourcing']
        ];
        root.innerHTML = `
            <div class="sg-hero"><div class="sg-hero-ic"><i class="fas fa-file-invoice-dollar"></i></div>
            <div><h2>Slip Gaji</h2><p>Import data gaji dari Excel, periksa penerimaan &amp; potongan, lalu kirim slip ke menu Slip Gaji karyawan.</p></div></div>
            <div class="sg-tabs">
                ${tabs.map(t => `<button type="button" class="sg-tab${this.tab === t[0] ? ' active' : ''}" onclick="slipGaji.switchTab('${t[0]}')">
                    <i class="fas ${t[1]}"></i> <span>${t[2]}</span></button>`).join('')}
            </div>
            <div id="sg-body"></div>`;
        this.renderTab();
    },

    async switchTab(t) {
        this.tab = t;
        document.querySelectorAll('#slip-gaji-root .sg-tab').forEach((el, i) => {
            el.classList.toggle('active', ['import', 'penerimaan', 'potongan', 'kirim', 'outsourcing'][i] === t);
        });
        await this.renderTab();
    },

    async renderTab() {
        const body = document.getElementById('sg-body');
        if (!body) return;
        if (this.tab === 'import') { this.renderImport(); return; }
        if (this.tab === 'outsourcing') { await slipOut.renderAdminTab(body); return; }
        body.innerHTML = '<div class="sg-card"><i class="fas fa-spinner fa-spin"></i> Memuat data...</div>';
        await this.loadRows();
        if (this.tab === 'kirim') await this.ensureEmployees();
        const b = document.getElementById('sg-body');
        if (!b) return;
        if (this.tab === 'penerimaan') this.renderData('p');
        else if (this.tab === 'potongan') this.renderData('k');
        else this.renderKirim();
    },

    async ensureEmployees() {
        if (this.employees.length) return;
        // hanya perlu kalau ada baris yang belum terpasang ke karyawan
        if (!this.rows.some(r => !r.userId)) return;
        try {
            const res = await api.getKaryawanList();
            this.employees = ((res && res.success && res.data) || [])
                .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || '')));
        } catch (e) { console.error('Gagal memuat karyawan:', e); }
    },

    _periodeBar(extra) {
        if (!this.periods.length) {
            return `<div class="sg-card"><div class="sg-empty"><i class="fas fa-inbox"></i>
                <p>Belum ada data gaji. Import file Excel terlebih dahulu di tab <b>Import Data</b>.</p></div></div>`;
        }
        return `<div class="sg-card sg-bar">
            <label>Periode
                <select id="sg-periode" onchange="slipGaji.changePeriode(this.value)">
                    ${this.periods.map(p => `<option value="${this._e(p.periode)}"${p.periode === this.periode ? ' selected' : ''}>${this._e(this.periodeLabel(p))} (${p.terkirim}/${p.total} terkirim)</option>`).join('')}
                </select>
            </label>
            <div class="sg-bar-actions">${extra || ''}</div>
        </div>`;
    },

    async changePeriode(v) {
        this.periode = v;
        await this.renderTab();
    },

    // =====================================================================
    //  ADMIN - Import
    // =====================================================================
    renderImport() {
        const body = document.getElementById('sg-body');
        const p = this.parsed;
        body.innerHTML = `
            <div class="sg-card">
                <h3 class="sg-h3"><i class="fas fa-file-excel"></i> Upload Data Excel Gaji</h3>
                <div class="sg-drop">
                    <input type="file" id="sg-file" accept=".xlsx" onchange="slipGaji.onFile(this)">
                    <small>Hanya menerima file Excel (.xlsx). Gunakan format yang sama dengan contoh.
                    <a href="#" onclick="slipGaji.downloadTemplate();return false;">Unduh contoh format</a></small>
                </div>
                <div id="sg-import-msg"></div>
            </div>
            <div id="sg-preview">${p ? this.previewHtml() : ''}</div>`;
    },

    async onFile(input) {
        const f = input.files && input.files[0];
        if (!f) return;
        const msg = document.getElementById('sg-import-msg');
        if (!/\.xlsx$/i.test(f.name)) {
            this.parsed = null;
            msg.innerHTML = '<div class="sg-alert sg-alert-err"><i class="fas fa-triangle-exclamation"></i> File harus berformat .xlsx</div>';
            document.getElementById('sg-preview').innerHTML = '';
            return;
        }
        msg.innerHTML = '<div class="sg-alert"><i class="fas fa-spinner fa-spin"></i> Membaca file...</div>';
        try {
            await this._ensureXlsxLib();
            const buf = await f.arrayBuffer();
            const wb = XLSX.read(buf, { type: 'array' });
            this.parsed = this.parseWorkbook(wb, f.name);
            msg.innerHTML = '';
            document.getElementById('sg-preview').innerHTML = this.previewHtml();
        } catch (e) {
            console.error('Gagal membaca Excel:', e);
            this.parsed = null;
            msg.innerHTML = `<div class="sg-alert sg-alert-err"><i class="fas fa-triangle-exclamation"></i> ${this._e(e.message || 'File Excel tidak bisa dibaca')}</div>`;
            document.getElementById('sg-preview').innerHTML = '';
        }
    },

    _norm(v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); },

    _toNum(v) {
        if (typeof v === 'number') return isFinite(v) ? Math.round(v) : 0;
        if (v == null) return 0;
        let s = String(v).replace(/rp\.?/gi, '').replace(/\s/g, '');
        if (!s) return 0;
        s = s.replace(/\./g, '').replace(',', '.');
        const n = parseFloat(s);
        return isFinite(n) ? Math.round(n) : 0;
    },

    _isBlank(v) { return v === null || v === undefined || String(v).trim() === ''; },

    /**
     * Format yang dibaca (sama dengan contoh excel_cth.xlsx):
     *  - Baris atas: "Gaji Bulan : Juli 2023", "Bendahara : NAMA  NIK. xxx"
     *  - Baris header: No | Nama | <kolom penerimaan...> | JUMLAH | Jumlah Bersih |
     *    <kolom potongan...> | E-mail | ... | JUMLAH POT | JMLH DITERIMA
     *  - Baris data di bawah header. Kolom yang kosong di SEMUA karyawan
     *    (mis. Uang Minyak) otomatis tidak ditampilkan di slip.
     */
    parseWorkbook(wb, fileName) {
        const ws = wb.Sheets[wb.SheetNames[0]];
        if (!ws || !ws['!ref']) throw new Error('Sheet pertama kosong');
        const range = XLSX.utils.decode_range(ws['!ref']);
        const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });

        // --- header ---
        let hi = -1;
        for (let i = 0; i < Math.min(aoa.length, 40); i++) {
            const r = aoa[i].map(c => this._norm(c));
            if (r.includes('nama') && r.includes('no') && r.some(c => c === 'jumlah')) { hi = i; break; }
        }
        if (hi < 0) throw new Error('Baris header tidak ditemukan. Pastikan ada kolom "No", "Nama" dan "JUMLAH" seperti contoh format.');
        const head = aoa[hi].map(c => this._norm(c));
        const iNama = head.indexOf('nama');
        const iJumlah = head.indexOf('jumlah');
        const iBersih = head.indexOf('jumlah bersih');
        const iEmail = head.findIndex(c => /^e-?mail$/.test(c));
        const iJumPot = head.indexOf('jumlah pot');
        const iTerima = head.findIndex(c => c === 'jmlh diterima' || c === 'jumlah diterima');
        if (iJumlah <= iNama) throw new Error('Kolom "JUMLAH" harus berada setelah kolom "Nama".');

        const potStart = (iBersih >= 0 ? iBersih : iJumlah) + 1;
        let potEnd = head.length;
        [iEmail, iJumPot, iTerima].forEach(x => { if (x >= potStart && x < potEnd) potEnd = x; });
        head.forEach((c, i) => { if (i >= potStart && i < potEnd && (c === 'anak' || c === 'no' || c === 'password')) potEnd = i; });

        const labelAt = i => String(aoa[hi][i] == null ? '' : aoa[hi][i]).trim();
        const pCols = [], kCols = [];
        for (let c = iNama + 1; c < iJumlah; c++) if (labelAt(c)) pCols.push(c);
        for (let c = potStart; c < potEnd; c++) if (labelAt(c)) kCols.push(c);
        if (!pCols.length) throw new Error('Kolom penerimaan tidak ditemukan.');
        if (!kCols.length) throw new Error('Kolom potongan tidak ditemukan.');

        // --- meta (baris di atas header) ---
        let bulan = 0, tahun = 0, bendahara = '', nik = '';
        for (let i = 0; i < hi; i++) {
            const r = aoa[i];
            const first = r.findIndex(c => !this._isBlank(c));
            if (first < 0) continue;
            const key = this._norm(r[first]);
            const rest = r.slice(first + 1).filter(c => !this._isBlank(c) && String(c).trim() !== ':');
            if (key === 'gaji bulan' && rest.length) {
                const m = String(rest[0]).trim().toLowerCase().match(/([a-z]+)\s+(\d{4})/);
                if (m) {
                    const bi = this.BULAN.findIndex(b => b.toLowerCase() === m[1]);
                    if (bi >= 0) { bulan = bi + 1; tahun = Number(m[2]); }
                }
            } else if (key === 'bendahara' && rest.length) {
                bendahara = String(rest[0]).trim();
                const ni = r.findIndex(c => this._norm(c).replace('.', '') === 'nik');
                if (ni >= 0) {
                    const v = r.slice(ni + 1).find(c => !this._isBlank(c));
                    if (v != null) nik = String(v).trim();
                }
            }
        }

        // --- baris data ---
        const rows = [];
        const colHasValue = new Set();
        let uncalculated = 0;
        for (let i = hi + 1; i < aoa.length; i++) {
            const r = aoa[i];
            const nama = r[iNama];
            if (this._isBlank(nama) || typeof nama !== 'string') continue;
            const cells = (cols) => cols.map(c => {
                const cell = ws[XLSX.utils.encode_cell({ r: range.s.r + i, c: range.s.c + c })];
                if (cell && cell.f && cell.v === undefined) uncalculated++;
                if (!this._isBlank(r[c])) colHasValue.add(c);
                return this._toNum(r[c]);
            });
            rows.push({
                nama: nama.trim(),
                email: iEmail >= 0 && !this._isBlank(r[iEmail]) ? String(r[iEmail]).trim() : '',
                p: cells(pCols),
                k: cells(kCols),
                xlJumlah: iJumlah >= 0 && typeof r[iJumlah] === 'number' ? Math.round(r[iJumlah]) : null,
                xPot: iJumPot >= 0 && typeof r[iJumPot] === 'number' ? Math.round(r[iJumPot]) : null,
                xTerima: iTerima >= 0 && typeof r[iTerima] === 'number' ? Math.round(r[iTerima]) : null
            });
        }
        if (!rows.length) throw new Error('Tidak ada baris karyawan di bawah header.');

        if (uncalculated > 0) {
            throw new Error('Ada rumus Excel yang belum terhitung (tidak punya nilai tersimpan). Buka file di Excel, simpan ulang (Ctrl+S), lalu import lagi.');
        }

        // buang kolom yang kosong di semua karyawan
        const keepP = pCols.map((c, idx) => ({ c, idx })).filter(o => colHasValue.has(o.c));
        const keepK = kCols.map((c, idx) => ({ c, idx })).filter(o => colHasValue.has(o.c));
        const pLabels = keepP.map(o => labelAt(o.c));
        const kLabels = keepK.map(o => labelAt(o.c));
        rows.forEach(r => {
            r.p = keepP.map(o => r.p[o.idx]);
            r.k = keepK.map(o => r.k[o.idx]);
        });

        // --- peringatan ---
        const warnings = [];
        const mism = [];
        rows.forEach(r => {
            const tp = r.p.reduce((a, b) => a + b, 0);
            const tk = r.k.reduce((a, b) => a + b, 0);
            if ((r.xlJumlah != null && r.xlJumlah !== tp) ||
                (r.xPot != null && r.xPot !== tk) ||
                (r.xTerima != null && r.xTerima !== tp - tk)) mism.push(r.nama);
        });
        if (mism.length) {
            warnings.push(`Total hitungan ulang berbeda dengan kolom JUMLAH/JUMLAH POT/JMLH DITERIMA di Excel untuk: ${mism.slice(0, 5).join(', ')}${mism.length > 5 ? ` dan ${mism.length - 5} lainnya` : ''}. Periksa kembali file Anda.`);
        }
        if (rows.some(r => !r.email)) warnings.push('Ada karyawan tanpa email - pencocokan ke akun karyawan memakai nama.');
        if (!bulan || !tahun) warnings.push('Bulan/tahun gaji tidak terbaca dari file - pilih manual di bawah.');

        return { fileName, bulan, tahun, bendahara, nik, pLabels, kLabels, rows, warnings };
    },

    previewHtml() {
        const p = this.parsed;
        if (!p) return '';
        const now = new Date().getFullYear();
        const years = []; for (let y = now - 5; y <= now + 1; y++) years.push(y);
        if (p.tahun && !years.includes(p.tahun)) years.push(p.tahun);
        years.sort();
        const sum = (a) => a.reduce((x, y) => x + y, 0);
        const existing = p.bulan && p.tahun && this.periods.some(x => x.periode === String(p.tahun * 100 + p.bulan));
        return `
        <div class="sg-card">
            <h3 class="sg-h3"><i class="fas fa-eye"></i> Pratinjau: ${this._e(p.fileName)}</h3>
            ${p.warnings.map(w => `<div class="sg-alert sg-alert-warn"><i class="fas fa-triangle-exclamation"></i> ${this._e(w)}</div>`).join('')}
            <div class="sg-form">
                <label>Bulan
                    <select id="sg-imp-bulan" onchange="slipGaji.onMeta()">
                        <option value="">Pilih bulan</option>
                        ${this.BULAN.map((b, i) => `<option value="${i + 1}"${p.bulan === i + 1 ? ' selected' : ''}>${b}</option>`).join('')}
                    </select></label>
                <label>Tahun
                    <select id="sg-imp-tahun" onchange="slipGaji.onMeta()">
                        <option value="">Pilih tahun</option>
                        ${years.map(y => `<option value="${y}"${p.tahun === y ? ' selected' : ''}>${y}</option>`).join('')}
                    </select></label>
                <label>Nama penandatangan
                    <input type="text" id="sg-imp-bend" value="${this._e(p.bendahara)}" oninput="slipGaji.onMeta()"></label>
                <label>NIK penandatangan
                    <input type="text" id="sg-imp-nik" value="${this._e(p.nik)}" oninput="slipGaji.onMeta()"></label>
            </div>
            <p class="sg-note">${p.rows.length} karyawan &bull; ${p.pLabels.length} komponen penerimaan &bull; ${p.kLabels.length} komponen potongan</p>
            <div id="sg-replace-note">${existing ? '<div class="sg-alert sg-alert-warn"><i class="fas fa-circle-info"></i> Data periode ini sudah ada. Import akan menggantinya (status "terkirim" karyawan yang sama dipertahankan).</div>' : ''}</div>
            <div class="sg-table-wrap">
                <table class="sg-table">
                    <thead><tr><th>No</th><th>Nama</th><th>Email</th><th class="r">Penerimaan</th><th class="r">Potongan</th><th class="r">Gaji Bersih</th></tr></thead>
                    <tbody>${p.rows.map((r, i) => {
                        const tp = sum(r.p), tk = sum(r.k);
                        return `<tr><td>${i + 1}</td><td>${this._e(r.nama)}</td><td>${this._e(r.email || '-')}</td>
                            <td class="r">${this.rp(tp)}</td><td class="r">${this.rp(tk)}</td><td class="r"><b>${this.rp(tp - tk)}</b></td></tr>`;
                    }).join('')}</tbody>
                </table>
            </div>
            <div class="sg-actions">
                <button type="button" class="sg-btn" onclick="slipGaji.cancelImport()">Batal</button>
                <button type="button" class="sg-btn sg-btn-primary" id="sg-do-import" onclick="slipGaji.doImport()"><i class="fas fa-upload"></i> Impor</button>
            </div>
        </div>`;
    },

    onMeta() {
        const p = this.parsed; if (!p) return;
        p.bulan = Number(document.getElementById('sg-imp-bulan').value) || 0;
        p.tahun = Number(document.getElementById('sg-imp-tahun').value) || 0;
        p.bendahara = document.getElementById('sg-imp-bend').value.trim();
        p.nik = document.getElementById('sg-imp-nik').value.trim();
        const note = document.getElementById('sg-replace-note');
        if (note) {
            const exists = p.bulan && p.tahun && this.periods.some(x => x.periode === String(p.tahun * 100 + p.bulan));
            note.innerHTML = exists ? '<div class="sg-alert sg-alert-warn"><i class="fas fa-circle-info"></i> Data periode ini sudah ada. Import akan menggantinya (status "terkirim" karyawan yang sama dipertahankan).</div>' : '';
        }
    },

    cancelImport() {
        this.parsed = null;
        this.renderImport();
    },

    async doImport() {
        const p = this.parsed;
        if (!p || this.busy) return;
        this.onMeta();
        if (!p.bulan || !p.tahun) { toast.warning('Pilih bulan dan tahun gaji terlebih dahulu'); return; }
        const exists = this.periods.some(x => x.periode === String(p.tahun * 100 + p.bulan));
        if (exists && !confirm(`Data gaji ${this.namaBulan(p.bulan)} ${p.tahun} sudah ada. Ganti dengan data dari file ini?`)) return;

        this.busy = true;
        const btn = document.getElementById('sg-do-import');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Mengimpor...'; }
        try {
            const res = await api.importSlipGaji({
                bulan: p.bulan, tahun: p.tahun, bendahara: p.bendahara, nikBendahara: p.nik,
                penerimaanLabels: p.pLabels, potonganLabels: p.kLabels,
                rows: p.rows.map(r => ({ nama: r.nama, email: r.email, penerimaan: r.p, potongan: r.k }))
            });
            if (res && res.success) {
                const d = res.data || {};
                let m = `${d.imported} data gaji berhasil diimpor.`;
                if (d.unmatched && d.unmatched.length) {
                    m += ` ${d.unmatched.length} belum cocok dengan data karyawan (bisa dipasangkan di tab Print & Kirim).`;
                    toast.warning(this._e(m));
                } else {
                    toast.success(this._e(m));
                }
                this.parsed = null;
                await this.loadPeriods(String(p.tahun * 100 + p.bulan));
                this.tab = 'kirim';
                this.renderAdmin();
            } else {
                toast.error(this._e((res && res.error) || 'Import gagal'));
            }
        } catch (e) {
            console.error('Import slip gaji gagal:', e);
            toast.error('Import gagal, periksa koneksi lalu coba lagi');
        } finally {
            this.busy = false;
            const b = document.getElementById('sg-do-import');
            if (b) { b.disabled = false; b.innerHTML = '<i class="fas fa-upload"></i> Impor'; }
        }
    },

    async downloadTemplate() {
        try {
            await this._ensureXlsxLib();
        } catch (e) { toast.error('Gagal memuat pustaka Excel'); return; }
        const pLabels = ['Gaji Pokok', 'Tunj. Kesehatan', 'Tunj. Kinerja', 'Tunj. Jabatan', 'Tunj. Kel. Anak/Istri', 'Tunj. Kehadiran', 'Tunj. Rumah', 'Uang Lembur', 'Uang Minum', 'Tunj. Kesejahteraan'];
        const kLabels = ['Dana Pensiun', 'Arisan D. Wanita', 'Arisan Pegawai', 'Sumbangan D. Wanita', 'Bon Koperasi', 'Iuran Koperasi', 'Barang Koperasi', 'Pot. Kematian', 'Angsuran Bank', 'Pot. Sumbangan', 'Pot. Absen Kehadiran & Kinerja', 'Arisan Sosialita', 'Korpri', 'BPJS Kesehatan', 'BPJS Ketenagakerjaan', 'Infaq', 'Sewa Rumah'];
        const header = ['No', 'Nama', ...pLabels, 'JUMLAH', 'Jumlah Bersih', ...kLabels, 'E-mail', 'JUMLAH POT', 'JMLH DITERIMA'];
        const jml = 3000000;
        const row = [1, 'Nama Karyawan', ...pLabels.map((_, i) => i === 0 ? 3000000 : 0), jml, jml, ...kLabels.map(() => 0), 'email@contoh.com', 0, jml];
        const aoa = [
            [null, 'Gaji Bulan', ':', 'Juli 2023'],
            [null, 'Bendahara', ':', 'NAMA PENANDATANGAN', null, 'NIK.', '00 00 000'],
            [],
            [],
            [],
            header,
            row
        ];
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'db_data');
        XLSX.writeFile(wb, 'contoh-format-slip-gaji.xlsx');
    },

    // =====================================================================
    //  ADMIN - Gaji Penerimaan / Potongan
    // =====================================================================
    // Cicilan Ke-/Tenor: label per karyawan, mis. "Angsuran Bank Ke-3/60", "Bon Koperasi Ke-1/10".
    // ke/tenor = nama field yang dikirim ke Apps Script (harus sama dengan SLIP_CICILAN di Slipgaji.gs)
    _cicilan: [
        { base: 'Angsuran Bank', ke: 'angsuranKe', tenor: 'angsuranTenor' },
        { base: 'Bon Koperasi', ke: 'bonKe', tenor: 'bonTenor' },
        { base: 'Barang Koperasi', ke: 'barangKe', tenor: 'barangTenor' }
    ],
    _cicOf(l) {
        const s = String(l || '');
        return this._cicilan.find(c => new RegExp('^\\s*' + c.base.replace(/\s+/g, '\\s*') + '(\\s*ke\\s*-?\\s*\\d*(\\s*\\/\\s*\\d*)?)?\\s*$', 'i').test(s)) || null;
    },
    _isAng(l) { return !!this._cicOf(l); },
    _angKe(l) { const m = String(l || '').match(/ke\s*-?\s*(\d+)/i); return m ? Number(m[1]) : 0; },
    _angTenor(l) { const m = String(l || '').match(/ke\s*-?\s*\d*\s*\/\s*(\d+)/i); return m ? Number(m[1]) : 0; },

    renderData(kind) {
        const body = document.getElementById('sg-body');
        const bar = this._periodeBar(this.periods.length
            ? `<button type="button" class="sg-btn sg-btn-primary" onclick="slipGaji.openForm('${kind}')"><i class="fas fa-plus"></i> Tambah Data</button>
               <button type="button" class="sg-btn sg-btn-danger" onclick="slipGaji.hapusPeriode()"><i class="fas fa-trash"></i> Hapus Data Periode</button>` : '');
        if (!this.periods.length) { body.innerHTML = bar; return; }
        const rows = this.rows;
        const labels = rows.length ? (rows[0].rincian[kind] || []).map(x => x[0]) : [];
        const stick = 'position:sticky;right:0;background:var(--color-white,#fff);box-shadow:-2px 0 4px rgba(0,0,0,.06)';
        const total = kind === 'p' ? 'totalPenerimaan' : 'totalPotongan';
        body.innerHTML = bar + `
        <div class="sg-card">
            <div class="sg-search"><i class="fas fa-search"></i>
                <input type="text" placeholder="Cari nama..." oninput="slipGaji.filterTable(this.value)"></div>
            <div class="sg-table-wrap">
                <table class="sg-table" id="sg-data-table">
                    <thead><tr><th>No</th><th>BLTH</th><th>Nama</th>${labels.map(l => `<th class="r">${this._e(kind === 'k' && this._cicOf(l) ? this._cicOf(l).base : l)}</th>`).join('')}<th class="r">${kind === 'p' ? 'Jumlah' : 'Jumlah Potongan'}</th><th style="position:sticky;right:0">Aksi</th></tr></thead>
                    <tbody>${rows.map((r, i) => `<tr data-q="${this._e(String(r.nama).toLowerCase())}">
                        <td>${i + 1}</td><td>${this._e(this.blth(r))}</td><td>${this._e(r.nama)}</td>
                        ${(r.rincian[kind] || []).map(x => `<td class="r">${this.rp(x[1])}${kind === 'k' && this._isAng(x[0]) && this._angKe(x[0]) ? ` <small style="color:#64748b">(ke-${this._angKe(x[0])}${this._angTenor(x[0]) ? '/' + this._angTenor(x[0]) : ''})</small>` : ''}</td>`).join('')}
                        <td class="r"><b>${this.rp(r[total])}</b></td>
                        <td style="${stick}">
                            <button type="button" class="sg-btn sg-btn-sm" onclick="slipGaji.openForm('${kind}', '${this._e(r.id)}')"><i class="fas fa-pen-to-square"></i> Edit</button>
                            <button type="button" class="sg-btn sg-btn-sm sg-btn-danger" onclick="slipGaji.hapusSatu('${this._e(r.id)}')"><i class="fas fa-trash"></i> Hapus</button>
                        </td></tr>`).join('')}
                    </tbody>
                </table>
            </div>
        </div>`;
    },

    filterTable(q) {
        q = String(q || '').toLowerCase().trim();
        document.querySelectorAll('#sg-data-table tbody tr, #sg-kirim-table tbody tr').forEach(tr => {
            tr.style.display = !q || (tr.dataset.q || '').includes(q) ? '' : 'none';
        });
    },

    // Modal konfirmasi hapus (pengganti confirm bawaan browser)
    // o: { title, msgHtml, okLabel, loadingLabel, icon, tone: 'danger'|'primary', action: async () => bool }
    _askConfirm(o) {
        this.closeDelete();
        const tone = o.tone === 'primary'
            ? { cls: 'sg-btn-primary', bg: '#FFFBEB', fg: '#F59E0B' }
            : { cls: 'sg-btn-danger', bg: '#FEF2F2', fg: '#EF4444' };
        const icon = o.icon || 'fa-trash';
        const el = document.createElement('div');
        el.className = 'sg-modal';
        el.id = 'sg-del-modal';
        el.innerHTML = `
            <div class="sg-modal-box" style="max-width:400px">
                <div class="sg-modal-body" style="text-align:center;padding:24px 22px 18px">
                    <div style="width:56px;height:56px;margin:0 auto 12px;border-radius:50%;background:${tone.bg};color:${tone.fg};display:flex;align-items:center;justify-content:center;font-size:1.5rem">
                        <i class="fas ${this._e(icon)}"></i></div>
                    <h3 style="margin:0 0 8px;font-size:1.05rem">${this._e(o.title)}</h3>
                    <div style="font-size:.86rem;color:#475569;line-height:1.55">${o.msgHtml}</div>
                    <div class="sg-actions" style="justify-content:center;margin-top:18px">
                        <button type="button" class="sg-btn" id="sg-del-cancel">Batal</button>
                        <button type="button" class="sg-btn ${tone.cls}" id="sg-del-ok"><i class="fas ${this._e(icon)}"></i> ${this._e(o.okLabel || 'Hapus')}</button>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(el);
        let running = false;
        const close = () => { if (!running) this.closeDelete(); };
        el.addEventListener('click', e => { if (e.target === el) close(); });
        el.querySelector('#sg-del-cancel').onclick = close;
        const ok = el.querySelector('#sg-del-ok');
        ok.onclick = async () => {
            if (running) return;
            running = true;
            el.querySelector('#sg-del-cancel').disabled = true;
            ok.disabled = true;
            ok.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${this._e(o.loadingLabel || 'Menghapus...')}`;
            let done = false;
            try { done = await o.action(); } catch (e) { console.error(e); toast.error('Terjadi kesalahan, coba lagi'); }
            running = false;
            if (done) { this.closeDelete(); return; }
            // gagal: modal tetap terbuka supaya bisa dicoba lagi / dibatalkan
            if (document.body.contains(el)) {
                ok.disabled = false;
                ok.innerHTML = `<i class="fas ${this._e(icon)}"></i> ${this._e(o.okLabel || 'Hapus')}`;
                el.querySelector('#sg-del-cancel').disabled = false;
            }
        };
        ok.focus();
    },

    closeDelete() {
        const el = document.getElementById('sg-del-modal');
        if (el) el.remove();
    },

    hapusPeriode() {
        const p = this.periods.find(x => x.periode === this.periode);
        if (!p) return;
        this._askConfirm({
            title: 'Hapus Data Periode?',
            okLabel: 'Hapus Semua',
            msgHtml: `Semua data gaji <b>${this._e(this.periodeLabel(p))}</b> (${this._e(p.total)} karyawan) akan dihapus.<br>Slip yang sudah terkirim ke karyawan juga ikut terhapus.`,
            action: async () => {
                const res = await api.hapusSlipGajiPeriode(this.periode);
                if (res && res.success) {
                    toast.success('Data gaji periode ini dihapus');
                    await this.loadPeriods('');
                    await this.renderTab();
                    return true;
                }
                toast.error(this._e((res && res.error) || 'Gagal menghapus data'));
                return false;
            }
        });
    },

    // =====================================================================
    //  ADMIN - Tambah / Edit / Hapus data per karyawan
    //  (dipakai di tab Gaji Penerimaan [kind 'p'] dan Gaji Potongan [kind 'k'])
    // =====================================================================
    async _fetchEmployees() {
        if (this.employees.length) return;
        try {
            const res = await api.getKaryawanList();
            this.employees = ((res && res.success && res.data) || [])
                .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || '')));
        } catch (e) { console.error('Gagal memuat karyawan:', e); }
    },

    async openForm(kind, id) {
        if (this._formBusy) return;
        const isEdit = !!id;
        const row = isEdit ? this._findRow(id) : null;
        if (isEdit && !row) return;
        const ref = row || this.rows[0];
        if (!ref) { toast.warning('Belum ada data pada periode ini'); return; }
        const labels = (ref.rincian[kind] || []).map(x => x[0]);
        const nilai = row ? (row.rincian[kind] || []).map(x => x[1]) : labels.map(() => 0);
        const judulJenis = kind === 'p' ? 'Gaji Penerimaan' : 'Gaji Potongan';

        let pilih = '';
        if (!isEdit) {
            await this._fetchEmployees();
            const sudah = new Set(this.rows.map(r => String(r.userId)).filter(Boolean));
            const namaAda = new Set(this.rows.map(r => String(r.nama).trim().toLowerCase()));
            const opts = this.employees
                .filter(e => !sudah.has(String(e.id)) && !namaAda.has(String(e.nama || '').trim().toLowerCase()))
                .map(e => `<option value="${this._e(e.id)}">${this._e(e.nama)}</option>`).join('');
            pilih = `
                <label style="grid-column:1/-1">Karyawan
                    <select id="sg-f-emp" onchange="slipGaji.onFormEmp()">
                        <option value="">- Ketik nama manual -</option>${opts}
                    </select></label>
                <label style="grid-column:1/-1" id="sg-f-nama-wrap">Nama
                    <input type="text" id="sg-f-nama" placeholder="Nama karyawan"></label>`;
        } else {
            pilih = `
                <label style="grid-column:1/-1">Nama
                    <input type="text" value="${this._e(row.nama)}" disabled></label>`;
        }

        this.closeForm();
        const p = this.periods.find(x => x.periode === this.periode);
        const el = document.createElement('div');
        el.className = 'sg-modal';
        el.id = 'sg-form-modal';
        el.innerHTML = `
            <div class="sg-modal-box">
                <div class="sg-modal-head">
                    <b>${isEdit ? 'Edit' : 'Tambah'} Data ${judulJenis}${p ? ' - ' + this._e(this.periodeLabel(p)) : ''}</b>
                    <div><button type="button" class="sg-btn sg-btn-sm" onclick="slipGaji.closeForm()"><i class="fas fa-times"></i></button></div>
                </div>
                <div class="sg-modal-body">
                    <div class="sg-form" style="margin-top:0">
                        ${pilih}
                        ${labels.map((l, i) => (kind === 'k' && this._isAng(l))
                            ? `<label style="grid-column:1/-1">${this._cicOf(l).base} Ke-/Tenor
                            <div style="display:flex;gap:8px">
                                <input type="number" class="sg-f-ke" data-cic="${this._cicilan.indexOf(this._cicOf(l))}" min="0" max="999" step="1" inputmode="numeric" placeholder="Ke-" title="Nomor cicilan bulan ini" value="${isEdit && this._angKe(l) ? this._angKe(l) : ''}" style="width:72px;flex:none">
                                <input type="number" class="sg-f-tn" data-cic="${this._cicilan.indexOf(this._cicOf(l))}" min="0" max="999" step="1" inputmode="numeric" placeholder="Tenor" title="Tenor (jumlah cicilan), mis. 60" value="${isEdit && this._angTenor(l) ? this._angTenor(l) : ''}" style="width:78px;flex:none">
                                <input type="number" class="sg-f-val" min="0" step="1" inputmode="numeric" value="${this._e(nilai[i] || 0)}" style="flex:1;min-width:0">
                            </div></label>`
                            : `<label>${this._e(l)}
                            <input type="number" class="sg-f-val" min="0" step="1" inputmode="numeric" value="${this._e(nilai[i] || 0)}"></label>`).join('')}
                        ${kind === 'k' && labels.some(l => this._isAng(l)) ? '<p class="sg-note" style="grid-column:1/-1;margin:0">Angsuran Bank, Bon Koperasi &amp; Barang Koperasi: isi nomor cicilan bulan ini (mis. 1) dan tenor (mis. 60) sehingga tertulis Ke-1/60. Saat import bulan berikutnya nomor otomatis naik +1, tenor tetap sama (ubah manual kalau perlu). Kosongkan jika tidak ingin mengubah, isi 0 untuk menghapus.</p>' : ''}
                    </div>
                    ${isEdit ? '' : '<p class="sg-note">Nominal sisi lainnya diisi 0. Lengkapi lewat tombol Edit di tab satunya.</p>'}
                    <div class="sg-actions">
                        <button type="button" class="sg-btn" onclick="slipGaji.closeForm()">Batal</button>
                        <button type="button" class="sg-btn sg-btn-primary" id="sg-f-save" onclick="slipGaji.saveForm('${kind}', '${isEdit ? this._e(id) : ''}')"><i class="fas fa-save"></i> Simpan</button>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(el);
        const first = el.querySelector(isEdit ? '.sg-f-val' : '#sg-f-emp');
        if (first) first.focus();
    },

    onFormEmp() {
        const sel = document.getElementById('sg-f-emp');
        const wrap = document.getElementById('sg-f-nama-wrap');
        if (wrap && sel) wrap.style.display = sel.value ? 'none' : '';
    },

    closeForm() {
        const el = document.getElementById('sg-form-modal');
        if (el) el.remove();
    },

    async saveForm(kind, id) {
        if (this._formBusy) return;
        const values = Array.from(document.querySelectorAll('#sg-form-modal .sg-f-val'))
            .map(i => Math.max(0, Math.round(Number(i.value) || 0)));
        const btn = document.getElementById('sg-f-save');
        let payload;
        if (id) {
            payload = { id, kind, values };
        } else {
            const userId = (document.getElementById('sg-f-emp') || {}).value || '';
            const nama = ((document.getElementById('sg-f-nama') || {}).value || '').trim();
            if (!userId && !nama) { toast.warning('Pilih karyawan atau isi nama terlebih dahulu'); return; }
            payload = { periode: this.periode, kind, values, userId, nama };
        }
        this._cicilan.forEach((c, ci) => {
            const keEl = document.querySelector('#sg-form-modal .sg-f-ke[data-cic="' + ci + '"]');
            const tnEl = document.querySelector('#sg-form-modal .sg-f-tn[data-cic="' + ci + '"]');
            const num = el => el.value.trim() !== '' ? Math.max(0, Math.min(999, Math.floor(Number(el.value) || 0))) : null;
            if (tnEl) payload[c.tenor] = num(tnEl);
            if (keEl) payload[c.ke] = num(keEl);
        });
        this._formBusy = true;
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...'; }
        try {
            const res = id ? await api.updateSlipGaji(payload) : await api.tambahSlipGaji(payload);
            if (res && res.success) {
                toast.success(id ? 'Data berhasil diperbarui' : 'Data berhasil ditambahkan');
                this.closeForm();
                await this.loadPeriods(this.periode);
                await this.renderTab();
            } else {
                toast.error(this._e((res && res.error) || 'Gagal menyimpan data'));
            }
        } catch (e) {
            console.error('Simpan data slip gagal:', e);
            toast.error('Gagal menyimpan data, periksa koneksi lalu coba lagi');
        } finally {
            this._formBusy = false;
            const b = document.getElementById('sg-f-save');
            if (b) { b.disabled = false; b.innerHTML = '<i class="fas fa-save"></i> Simpan'; }
        }
    },

    hapusSatu(id) {
        const r = this._findRow(id);
        if (!r) return;
        this._askConfirm({
            title: 'Hapus Data Gaji?',
            msgHtml: `Data gaji <b>${this._e(r.nama)}</b> (${this._e(this.blth(r))}) akan dihapus.<br>Penerimaan dan potongan karyawan ini ikut terhapus${r.status === 'terkirim' ? ', dan slipnya hilang dari menu Slip Gaji karyawan' : ''}.`,
            action: async () => {
                const res = await api.hapusSlipGaji(id);
                if (res && res.success) {
                    toast.success('Data gaji karyawan dihapus');
                    await this.loadPeriods(this.periode);
                    await this.renderTab();
                    return true;
                }
                toast.error(this._e((res && res.error) || 'Gagal menghapus data'));
                return false;
            }
        });
    },

    // =====================================================================
    //  ADMIN - Print & Kirim
    // =====================================================================
    renderKirim() {
        const body = document.getElementById('sg-body');
        const bar = this._periodeBar(this.periods.length ? `
            <button type="button" class="sg-btn" onclick="slipGaji.openTtd()" title="Tulis tanda tangan penandatangan untuk periode ini"><i class="fas fa-pen"></i> ${this._ttdFor({ periode: this.periode }) ? 'Ubah TTD' : 'Tanda Tangan'}</button>
            <button type="button" class="sg-btn sg-btn-primary" onclick="slipGaji.kirimSemua(this)"><i class="fas fa-paper-plane"></i> Kirim ke Semua Karyawan</button>
            <button type="button" class="sg-btn" onclick="slipGaji.printAll()"><i class="fas fa-print"></i> Cetak Semua Slip</button>
            <button type="button" class="sg-btn" onclick="slipGaji.printDaftar()"><i class="fas fa-list"></i> Cetak Daftar Gaji</button>` : '');
        if (!this.periods.length) { body.innerHTML = bar; return; }
        const rows = this.rows;
        const terkirim = rows.filter(r => r.status === 'terkirim').length;
        const unmatched = rows.filter(r => !r.userId).length;
        body.innerHTML = bar + `
        <div class="sg-card">
            <div class="sg-chips">
                <span class="sg-chip">${rows.length} karyawan</span>
                <span class="sg-chip ok">${terkirim} terkirim</span>
                <span class="sg-chip">${rows.length - terkirim} belum dikirim</span>
                ${unmatched ? `<span class="sg-chip warn">${unmatched} belum cocok dengan akun karyawan</span>` : ''}
            </div>
            <div class="sg-search"><i class="fas fa-search"></i>
                <input type="text" placeholder="Cari nama..." oninput="slipGaji.filterTable(this.value)"></div>
            <div class="sg-table-wrap">
                <table class="sg-table" id="sg-kirim-table">
                    <thead><tr><th>No</th><th>Nama</th><th>Email</th><th class="r">Gaji Bersih</th><th>Status</th><th>Aksi</th></tr></thead>
                    <tbody>${rows.map((r, i) => this.kirimRowHtml(r, i)).join('')}</tbody>
                </table>
            </div>
        </div>`;
    },

    kirimRowHtml(r, i) {
        let status;
        if (!r.userId) status = '<span class="sg-chip warn">Belum cocok</span>';
        else if (r.status === 'terkirim') status = '<span class="sg-chip ok">Terkirim</span>';
        else status = '<span class="sg-chip">Belum dikirim</span>';

        let aksi;
        if (!r.userId) {
            aksi = `<button type="button" class="sg-assign-btn" onclick="slipGaji.openAssign(this, '${this._e(r.id)}')">
                <i class="fas fa-user-plus"></i><span>Pilih karyawan...</span><i class="fas fa-chevron-down"></i></button>`;
        } else {
            aksi = `<button type="button" class="sg-btn sg-btn-sm" onclick="slipGaji.openSlip('${this._e(r.id)}')"><i class="fas fa-eye"></i></button>
                <button type="button" class="sg-btn sg-btn-sm" onclick="slipGaji.printOne('${this._e(r.id)}')"><i class="fas fa-print"></i></button>
                <button type="button" class="sg-btn sg-btn-sm sg-btn-primary" onclick="slipGaji.kirimSatu('${this._e(r.id)}', this)">
                    <i class="fas fa-paper-plane"></i> ${r.status === 'terkirim' ? 'Kirim Ulang' : 'Kirim'}</button>`;
        }
        return `<tr data-q="${this._e((String(r.nama) + ' ' + String(r.email)).toLowerCase())}">
            <td>${i + 1}</td><td>${this._e(r.nama)}</td><td>${this._e(r.email || '-')}</td>
            <td class="r"><b>${this.rp(r.gajiBersih)}</b></td><td>${status}</td><td class="nowrap">${aksi}</td></tr>`;
    },

    // Dropdown pilih karyawan yang bisa dicari (menggantikan <select> biasa
    // yang harus di-scroll). Memanggil assign() yang sama seperti sebelumnya.
    openAssign(btn, rowId) {
        this.closeAssign();
        const row = (this.rows || []).find(r => String(r.id) === String(rowId));
        const namaRow = String((row && row.nama) || '').toLowerCase();
        const toks = namaRow.split(/[\s.,]+/).filter(t => t.length > 2);
        const list = (this.employees || []).map(e => {
            const n = String(e.nama || '').toLowerCase();
            const score = toks.reduce((a, t) => a + (n.indexOf(t) !== -1 ? 1 : 0), 0);
            return { id: e.id, nama: e.nama || '-', sub: e.jabatan || e.bagian || '', score, low: n };
        }).sort((x, y) => (y.score - x.score) || String(x.nama).localeCompare(String(y.nama), 'id'));

        const pop = document.createElement('div');
        pop.className = 'sg-pop';
        pop.innerHTML = `
            <div class="sg-pop-head"><i class="fas fa-search"></i><input type="text" placeholder="Cari nama karyawan..." autocomplete="off"></div>
            <div class="sg-pop-list"></div>`;
        document.body.appendChild(pop);
        const listEl = pop.querySelector('.sg-pop-list');
        const input = pop.querySelector('input');

        const draw = () => {
            const q = input.value.trim().toLowerCase();
            const items = list.filter(x => !q || x.low.indexOf(q) !== -1 || String(x.sub).toLowerCase().indexOf(q) !== -1);
            listEl.innerHTML = items.length ? items.map(x => `
                <button type="button" class="sg-pop-item" data-id="${this._e(x.id)}">
                    <span class="sg-pop-name">${this._e(x.nama)}</span>
                    ${x.score > 0 && !q ? '<span class="sg-pop-tag">Mirip</span>' : ''}
                    ${x.sub ? `<span class="sg-pop-sub">${this._e(x.sub)}</span>` : ''}
                </button>`).join('') : '<div class="sg-pop-empty">Tidak ada karyawan yang cocok</div>';
        };
        draw();
        input.addEventListener('input', draw);
        listEl.addEventListener('click', (e) => {
            const it = e.target.closest('.sg-pop-item');
            if (!it) return;
            this.closeAssign();
            this.assign(rowId, it.dataset.id);
        });

        // posisi: di bawah tombol, atau di atasnya kalau ruang bawah sempit
        const r = btn.getBoundingClientRect();
        const w = Math.min(320, window.innerWidth - 16);
        pop.style.width = w + 'px';
        pop.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
        const h = pop.offsetHeight;
        const below = window.innerHeight - r.bottom;
        pop.style.top = (below >= Math.min(h, 300) + 8 || below >= r.top ? r.bottom + 6 : Math.max(8, r.top - h - 6)) + 'px';

        this._assignPop = pop;
        this._assignOut = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) this.closeAssign(); };
        this._assignKey = (e) => { if (e.key === 'Escape') this.closeAssign(); };
        setTimeout(() => document.addEventListener('mousedown', this._assignOut), 0);
        document.addEventListener('keydown', this._assignKey);
        window.addEventListener('scroll', this._assignScroll = () => this.closeAssign(), true);
        input.focus();
    },

    closeAssign() {
        if (this._assignPop) { this._assignPop.remove(); this._assignPop = null; }
        if (this._assignOut) document.removeEventListener('mousedown', this._assignOut);
        if (this._assignKey) document.removeEventListener('keydown', this._assignKey);
        if (this._assignScroll) window.removeEventListener('scroll', this._assignScroll, true);
        this._assignOut = this._assignKey = this._assignScroll = null;
    },

    async assign(id, userId) {
        if (!userId) return;
        try {
            const res = await api.assignSlipGajiKaryawan(id, userId);
            if (res && res.success) {
                toast.success('Slip dipasangkan ke karyawan');
                await this.renderTab();
            } else {
                toast.error(this._e((res && res.error) || 'Gagal memasangkan'));
            }
        } catch (e) {
            console.error(e);
            toast.error('Gagal memasangkan karyawan');
        }
    },

    async _kirim(payload, confirmMsg, btn) {
        if (this.busy) return false;
        if (confirmMsg && !confirm(confirmMsg)) return false;
        let ok = false;
        this.busy = true;
        // animasi loading pada tombol yang diklik; tombol kirim lain dikunci sementara
        const lockBtns = Array.from(document.querySelectorAll('#slip-gaji-root button[onclick*="slipGaji.kirim"]'));
        const oldHtml = btn ? btn.innerHTML : '';
        lockBtns.forEach(x => { x.disabled = true; });
        if (btn) btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Mengirim...';
        try {
            const res = await api.kirimSlipGaji(payload);
            if (res && res.success) {
                const d = res.data || {};
                let m = `${d.sent} slip terkirim ke menu Slip Gaji karyawan.`;
                if (d.skipped) m += ` ${d.skipped} dilewati karena belum cocok dengan akun karyawan.`;
                toast.success(this._e(m));
                ok = true;
                await this.loadPeriods(this.periode);
                await this.renderTab();
            } else {
                toast.error(this._e((res && res.error) || 'Gagal mengirim slip'));
            }
        } catch (e) {
            console.error(e);
            toast.error('Gagal mengirim slip');
        } finally {
            this.busy = false;
            // kalau tabel tidak dirender ulang (gagal), kembalikan tombol seperti semula
            lockBtns.forEach(x => { if (document.body.contains(x)) x.disabled = false; });
            if (btn && document.body.contains(btn)) btn.innerHTML = oldHtml;
        }
        return ok;
    },

    kirimSatu(id, btn) { return this._kirim({ ids: [id] }, '', btn); },

    kirimSemua(btn) {
        const p = this.periods.find(x => x.periode === this.periode);
        if (!p) return;
        this._askConfirm({
            title: 'Kirim ke Semua Karyawan?',
            tone: 'primary',
            icon: 'fa-paper-plane',
            okLabel: 'Kirim Semua',
            loadingLabel: 'Mengirim...',
            msgHtml: `Slip gaji <b>${this._e(this.periodeLabel(p))}</b> (${this._e(p.total)} karyawan) akan dikirim.<br>Slip langsung muncul di menu Slip Gaji masing-masing karyawan.`,
            action: () => this._kirim({ periode: this.periode, semua: true }, '', btn)
        });
    },

    // =====================================================================
    //  Slip: tampilan, modal, cetak
    // =====================================================================
    _findRow(id) { return this.rows.find(r => String(r.id) === String(id)); },

    _logoUrl() {
        try { return new URL('assets/logo-taa.png', window.location.href).href; } catch (e) { return 'assets/logo-taa.png'; }
    },

    _tglCetak() {
        const d = new Date();
        return `${d.getDate()} ${this.namaBulan(d.getMonth() + 1)} ${d.getFullYear()}`;
    },

    _ttdFor(r) { return String((this.ttdMap || {})[String(r.periode)] || ''); },

    // Gambar tanda tangan di lembar slip (kalau sudah ada); kalau belum,
    // tampil teks "Ttd" seperti semula.
    _ttdHtml(r) {
        const t = this._ttdFor(r);
        return t
            ? `<div>Ttd</div><img class="sg-ttd-img" src="${this._e(t)}" alt="Tanda tangan" style="display:block;margin:2px auto;height:54px;max-width:200px;object-fit:contain">`
            : '<div class="sg-ttd-sp">Ttd</div>';
    },

    slipHtml(r, no) {
        const li = (arr) => arr.map((x, i) => `
            <tr><td class="n">${i + 1}.</td><td>${this._e(x[0])}</td><td class="v">${this.rp(x[1])}</td></tr>`).join('');
        return `
        <div class="sg-slip">
            <div class="sg-kop">
                <img src="${this._e(this._logoUrl())}" alt="">
                <div><b>${this._e(this.COMPANY_NAME)}</b><span>${this._e(this.COMPANY_SUB)}</span></div>
            </div>
            <div class="sg-kop-line"></div>
            <div class="sg-slip-title">${this._e(this.SLIP_TITLE)}</div>
            <table class="sg-meta">
                <tr><td>BLTH</td><td>: ${this._e(this.periodeLabel(r))}</td><td class="r">${no ? 'No. ' + this._e(no) : ''}</td></tr>
                <tr><td>NAMA</td><td colspan="2">: ${this._e(r.nama)}</td></tr>
            </table>
            <table class="sg-items">
                <tr><td colspan="3" class="sg-sec">PENERIMAAN</td></tr>
                ${li(r.rincian.p)}
                <tr class="tot net"><td colspan="2">JUMLAH (a)</td><td class="v">${this.rp(r.totalPenerimaan)}</td></tr>
                <tr><td colspan="3" class="sg-sec">POTONGAN</td></tr>
                ${li(r.rincian.k)}
                <tr class="tot"><td colspan="2">JUMLAH (b)</td><td class="v">${this.rp(r.totalPotongan)}</td></tr>
                <tr class="tot net"><td colspan="2">Jumlah diterima (a-b)</td><td class="v">${this.rp(r.gajiBersih)}</td></tr>
            </table>
            <div class="sg-ttd">
                <div>${this._e(this.KOTA)}, ${this._e(this._tglCetak())}</div>
                <div>${this._e(this.JABATAN_TTD)}</div>
                ${this._ttdHtml(r)}
                <div class="sg-ttd-name">${this._e(r.bendahara || '')}</div>
                ${r.nikBendahara ? `<div>NIK. ${this._e(r.nikBendahara)}</div>` : ''}
            </div>
            <div class="sg-thanks">Terima Kasih.</div>
        </div>`;
    },

    _printCss() {
        return `
        *{box-sizing:border-box} body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#000;margin:0;padding:16px}
        .sg-slip{width:360px;max-width:100%;margin:0 0 24px 0;text-align:left;page-break-after:always}
        .sg-slip:last-child{page-break-after:auto}
        .sg-kop{display:flex;align-items:center;gap:10px}
        .sg-kop img{width:46px;height:46px;object-fit:contain}
        .sg-kop b{display:block;font-size:13px}.sg-kop span{font-size:11px}
        .sg-kop-line{border-top:3px double #333;margin:6px 0 10px}
        .sg-slip-title{text-align:center;font-weight:700;font-size:12px;margin-bottom:10px}
        table{border-collapse:collapse;width:100%}
        .sg-meta td{padding:1px 0}.sg-meta td:first-child{width:50px}
        .sg-items td{padding:1px 2px;vertical-align:top}
        .sg-items .n{width:24px}.v{text-align:left;white-space:nowrap}.sg-items .v{width:108px}
        .r{text-align:right}
        .sg-sec{font-weight:700;text-decoration:underline;padding-top:8px!important}
        .tot td{font-weight:700;padding-top:3px!important}
        .net .v{border:1px solid #000;padding:1px 6px}
        .sg-ttd{margin-top:14px;text-align:center;line-height:1.5}
        .sg-ttd-sp{margin-top:34px;color:#555}.sg-ttd-name{font-weight:700;text-decoration:underline;letter-spacing:2px}
        .sg-thanks{margin-top:10px}
        .sg-list-title{text-align:center;font-weight:700;font-size:14px;margin:6px 0 2px}
        .sg-list th,.sg-list td{border:1px solid #444;padding:4px 6px}.sg-list th{background:#eee}
        @page{margin:12mm}`;
    },

    _printHtml(bodyHtml, title) {
        const w = window.open('', '_blank');
        if (!w) { toast.error('Pop-up diblokir browser. Izinkan pop-up untuk mencetak.'); return; }
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${this._e(title)}</title>
            <style>${this._printCss()}</style></head><body>${bodyHtml}
            <script>window.onload=function(){setTimeout(function(){window.print();},350);};<\/script></body></html>`);
        w.document.close();
    },

    printOne(id) {
        const r = this._findRow(id);
        if (!r) return;
        const no = this.rows.indexOf(r) + 1;
        this._printHtml(this.slipHtml(r, this.isAdminView ? no : ''), `Slip Gaji ${r.nama} ${this.blth(r)}`);
    },

    printAll() {
        if (!this.rows.length) { toast.warning('Belum ada data untuk dicetak'); return; }
        const p = this.periods.find(x => x.periode === this.periode);
        this._printHtml(this.rows.map((r, i) => this.slipHtml(r, i + 1)).join(''), `Slip Gaji ${p ? this.periodeLabel(p) : ''}`);
    },

    printDaftar() {
        if (!this.rows.length) { toast.warning('Belum ada data untuk dicetak'); return; }
        const p = this.periods.find(x => x.periode === this.periode);
        const first = this.rows[0];
        const html = `
            <div class="sg-list-title">${this._e(this.COMPANY_NAME)} ${this._e(this.COMPANY_SUB)}</div>
            <div class="sg-list-title">Daftar Gaji Karyawan</div>
            <p>Bulan : ${this._e(this.namaBulan(first.bulan))}<br>Tahun : ${this._e(first.tahun)}</p>
            <table class="sg-list"><thead><tr><th>No</th><th>Nama Karyawan</th><th>Gaji Penerimaan</th><th>Gaji Potongan</th><th>Gaji Bersih</th></tr></thead>
            <tbody>${this.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${this._e(r.nama)}</td>
                <td class="r">${this.rp(r.totalPenerimaan)}</td><td class="r">${this.rp(r.totalPotongan)}</td><td class="r">${this.rp(r.gajiBersih)}</td></tr>`).join('')}</tbody></table>
            <div class="sg-ttd" style="width:260px;margin-left:auto">
                <div>${this._e(this.KOTA)}, ${this._e(this._tglCetak())}</div><div>${this._e(this.JABATAN_TTD)}</div>
                ${this._ttdHtml(first)}<div class="sg-ttd-name">${this._e(first.bendahara || '')}</div>
                ${first.nikBendahara ? `<div>NIK. ${this._e(first.nikBendahara)}</div>` : ''}</div>`;
        this._printHtml(html, `Daftar Gaji ${p ? this.periodeLabel(p) : ''}`);
    },

    // =====================================================================
    //  Tanda tangan (TTD) penandatangan - tombol pensil di tab Print & Kirim
    //  Digambar langsung (jari / mouse / stylus), disimpan per periode, lalu
    //  tampil di lembar slip (tampilan & cetak) menggantikan teks "Ttd".
    // =====================================================================
    openTtd() {
        if (!this.periode) return;
        this.closeTtd();
        const p = this.periods.find(x => x.periode === this.periode);
        const cur = this._ttdFor({ periode: this.periode });
        const el = document.createElement('div');
        el.className = 'sg-modal';
        el.id = 'sg-ttd-modal';
        el.innerHTML = `
            <div class="sg-modal-box">
                <div class="sg-modal-head">
                    <b><i class="fas fa-pen"></i> Tanda Tangan${p ? ' - ' + this._e(this.periodeLabel(p)) : ''}</b>
                    <div><button type="button" class="sg-btn sg-btn-sm" onclick="slipGaji.closeTtd()"><i class="fas fa-times"></i></button></div>
                </div>
                <div class="sg-modal-body">
                    <p class="sg-note" style="margin-top:0">Tanda tangani di kotak berikut dengan jari, mouse, atau pena stylus. Hasilnya tampil di semua slip periode ini.</p>
                    <div style="position:relative;border:1.5px dashed #cbd5e1;border-radius:12px;background:#fff">
                        <canvas id="sg-ttd-canvas" style="display:block;width:100%;height:180px;touch-action:none;cursor:crosshair"></canvas>
                        <span id="sg-ttd-hint" style="position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);text-align:center;color:#cbd5e1;pointer-events:none;font-size:.9rem">Tanda tangan di sini</span>
                    </div>
                    ${cur ? `<p class="sg-note">TTD tersimpan: <img src="${this._e(cur)}" alt="" style="height:30px;vertical-align:middle;margin:0 6px"> Coretan baru akan menggantinya.</p>` : ''}
                    <div class="sg-actions" style="justify-content:space-between;flex-wrap:wrap">
                        <span style="display:flex;gap:8px;flex-wrap:wrap">
                            <button type="button" class="sg-btn sg-btn-sm" id="sg-ttd-clear"><i class="fas fa-eraser"></i> Ulangi</button>
                            ${cur ? '<button type="button" class="sg-btn sg-btn-sm sg-btn-danger" id="sg-ttd-del"><i class="fas fa-trash"></i> Hapus TTD</button>' : ''}
                        </span>
                        <span style="display:flex;gap:8px">
                            <button type="button" class="sg-btn" onclick="slipGaji.closeTtd()">Batal</button>
                            <button type="button" class="sg-btn sg-btn-primary" id="sg-ttd-save"><i class="fas fa-save"></i> Simpan</button>
                        </span>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(el);

        const cv = el.querySelector('#sg-ttd-canvas');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rect = cv.getBoundingClientRect();
        cv.width = Math.round(rect.width * dpr);
        cv.height = Math.round(rect.height * dpr);
        const ctx = cv.getContext('2d');
        ctx.scale(dpr, dpr);
        ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
        let drawing = false, last = null, dirty = false;
        const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
        const mark = () => { if (!dirty) { dirty = true; const h = el.querySelector('#sg-ttd-hint'); if (h) h.style.display = 'none'; } };
        cv.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            try { cv.setPointerCapture(e.pointerId); } catch (err) { /* abaikan */ }
            drawing = true; last = pos(e); mark();
            ctx.beginPath(); ctx.arc(last.x, last.y, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fillStyle = '#111'; ctx.fill();
        });
        cv.addEventListener('pointermove', (e) => {
            if (!drawing) return;
            e.preventDefault();
            const pt = pos(e), mid = { x: (last.x + pt.x) / 2, y: (last.y + pt.y) / 2 };
            ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y); ctx.lineTo(pt.x, pt.y); ctx.stroke();
            last = pt;
        });
        const stop = () => { drawing = false; };
        cv.addEventListener('pointerup', stop);
        cv.addEventListener('pointercancel', stop);
        cv.addEventListener('pointerleave', stop);

        el.querySelector('#sg-ttd-clear').onclick = () => {
            ctx.clearRect(0, 0, cv.width, cv.height); dirty = false;
            const h = el.querySelector('#sg-ttd-hint'); if (h) h.style.display = '';
        };
        const del = el.querySelector('#sg-ttd-del');
        if (del) del.onclick = () => {
            if (this._ttdBusy) return;
            this._saveTtd('', del);
        };
        el.querySelector('#sg-ttd-save').onclick = () => {
            if (this._ttdBusy) return;
            if (!dirty) { toast.warning('Tanda tangan masih kosong. Tulis dulu di kotak.'); return; }
            const png = this._exportTtd(cv);
            if (!png) { toast.warning('Tanda tangan tidak terbaca, coba tulis lagi'); return; }
            this._saveTtd(png, el.querySelector('#sg-ttd-save'));
        };
    },

    // Potong ruang kosong di sekeliling coretan, perkecil, jadikan PNG
    // transparan (cukup kecil untuk disimpan di 1 sel Google Sheets).
    _exportTtd(cv) {
        const w = cv.width, h = cv.height;
        const data = cv.getContext('2d').getImageData(0, 0, w, h).data;
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (data[(y * w + x) * 4 + 3] > 8) {
                    if (x < x0) x0 = x; if (x > x1) x1 = x;
                    if (y < y0) y0 = y; if (y > y1) y1 = y;
                }
            }
        }
        if (x1 < 0) return '';
        const pad = 6;
        x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
        x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
        const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
        let scale = Math.min(1, 420 / cw, 170 / ch);
        for (let i = 0; i < 6; i++) {
            const out = document.createElement('canvas');
            out.width = Math.max(1, Math.round(cw * scale));
            out.height = Math.max(1, Math.round(ch * scale));
            out.getContext('2d').drawImage(cv, x0, y0, cw, ch, 0, 0, out.width, out.height);
            const url = out.toDataURL('image/png');
            if (url.length <= 44000) return url;
            scale *= 0.75;
        }
        return '';
    },

    async _saveTtd(ttd, btn) {
        this._ttdBusy = true;
        const old = btn ? btn.innerHTML : '';
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...'; }
        try {
            const res = await api.simpanSlipGajiTtd({ periode: this.periode, ttd });
            if (res && res.success) {
                this.ttdMap[this.periode] = ttd;
                toast.success(ttd ? 'Tanda tangan disimpan' : 'Tanda tangan dihapus');
                this.closeTtd();
                if (this.tab === 'kirim') this.renderKirim();
            } else {
                toast.error(this._e((res && res.error) || 'Gagal menyimpan tanda tangan'));
            }
        } catch (e) {
            console.error('Simpan TTD gagal:', e);
            toast.error('Gagal menyimpan tanda tangan, periksa koneksi lalu coba lagi');
        } finally {
            this._ttdBusy = false;
            if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = old; }
        }
    },

    closeTtd() {
        const el = document.getElementById('sg-ttd-modal');
        if (el) el.remove();
    },

    // Tampilan karyawan: slip gaji hanya terbuka setelah memasukkan kata sandi akun (sama seperti saat login).
    // Tampilan admin (daftar semua slip) tidak diminta lagi.
    openSlip(id) {
        if (this.isAdminView) { this._bukaSlip(id); return; }
        this._mintaPassword(() => this._bukaSlip(id));
    },

    _mintaPassword(onOk) {
        const old = document.getElementById('sg-pw-modal');
        if (old) old.remove();
        const el = document.createElement('div');
        el.className = 'sg-modal';
        el.id = 'sg-pw-modal';
        el.innerHTML = `
            <div class="sg-modal-box" style="max-width:380px">
                <div class="sg-modal-head"><b><i class="fas fa-lock"></i> Masukkan Kata Sandi</b>
                    <div><button type="button" class="sg-btn sg-btn-sm" id="sg-pw-x"><i class="fas fa-times"></i></button></div></div>
                <div class="sg-modal-body">
                    <p style="margin:0 0 12px;font-size:.88rem;color:#64748B">Slip gaji bersifat rahasia. Masukkan kata sandi akun Anda (yang dipakai saat login) untuk membukanya.</p>
                    <input type="password" id="sg-pw-input" autocomplete="current-password" placeholder="Kata sandi"
                        style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font-size:.95rem">
                    <div id="sg-pw-err" style="min-height:18px;margin:8px 0 0;font-size:.8rem;color:#DC2626"></div>
                    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
                        <button type="button" class="sg-btn" id="sg-pw-batal">Batal</button>
                        <button type="button" class="sg-btn sg-btn-primary" id="sg-pw-ok"><i class="fas fa-unlock"></i> Buka Slip</button>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(el);
        const input = el.querySelector('#sg-pw-input'), err = el.querySelector('#sg-pw-err'), ok = el.querySelector('#sg-pw-ok');
        const tutup = () => el.remove();
        el.addEventListener('click', e => { if (e.target === el) tutup(); });
        el.querySelector('#sg-pw-x').onclick = tutup;
        el.querySelector('#sg-pw-batal').onclick = tutup;
        let sibuk = false;
        const kirim = async () => {
            if (sibuk) return;
            const pw = input.value;
            if (!pw) { err.textContent = 'Kata sandi wajib diisi.'; return; }
            const u = auth.getCurrentUser ? auth.getCurrentUser() : auth.currentUser;
            if (!u) { err.textContent = 'Sesi tidak valid. Silakan login ulang.'; return; }
            sibuk = true; ok.disabled = true; err.textContent = '';
            ok.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Memeriksa...';
            try {
                const res = await api.verifyPassword(u.id, u.role, pw);
                if (res && res.success) { tutup(); onOk(); return; }
                err.textContent = (res && res.error) || 'Kata sandi salah.';
                input.value = ''; input.focus();
            } catch (e) {
                err.textContent = 'Gagal memeriksa kata sandi. Periksa koneksi lalu coba lagi.';
            }
            sibuk = false; ok.disabled = false; ok.innerHTML = '<i class="fas fa-unlock"></i> Buka Slip';
        };
        ok.onclick = kirim;
        input.addEventListener('keydown', e => { if (e.key === 'Enter') kirim(); });
        setTimeout(() => input.focus(), 50);
    },

    _bukaSlip(id) {
        const r = this._findRow(id);
        if (!r) return;
        this.closeSlip();
        const no = this.isAdminView ? this.rows.indexOf(r) + 1 : '';
        const el = document.createElement('div');
        el.className = 'sg-modal';
        el.id = 'sg-modal';
        el.innerHTML = `
            <div class="sg-modal-box">
                <div class="sg-modal-head">
                    <b>Slip Gaji - ${this._e(this.namaBulan(r.bulan))} ${this._e(r.tahun)}</b>
                    <div>
                        <button type="button" class="sg-btn sg-btn-sm sg-btn-primary" onclick="slipGaji.printOne('${this._e(r.id)}')"><i class="fas fa-print"></i> Cetak</button>
                        <button type="button" class="sg-btn sg-btn-sm" onclick="slipGaji.closeSlip()"><i class="fas fa-times"></i></button>
                    </div>
                </div>
                <div class="sg-modal-body">${this.slipHtml(r, no)}</div>
            </div>`;
        el.addEventListener('click', e => { if (e.target === el) this.closeSlip(); });
        document.body.appendChild(el);
    },

    closeSlip() {
        const el = document.getElementById('sg-modal');
        if (el) el.remove();
    }
};

// =====================================================================
//  SLIP OUTSOURCING (format Koperasi) - Admin input & Karyawan Outsourcing menerima lembar slip
//  Backend: SlipOutsourcing.gs. Slip Gaji karyawan lain (slipGaji di atas) TIDAK terpengaruh.
// =====================================================================
const slipOut = {
    // Kop & identitas di lembar slip (ubah di sini kalau ada perubahan)
    KOP_NAMA: 'KOPERASI KONSUMEN TIRTA AGUNG AMUNTAI',
    KOP_BARIS: [
        'BADAN HUKUM NOMOR : 021/BH/IX/1996 TGL 12 JUNI 1996',
        'PERUBAHAN ANGGARAN DASAR NOMOR : AHU-0000406.AH.01.39.TAHUN 2026',
        'JL. PALANG MERAH NO 319 A KEL. MURUNG SARI KEC. AMUNTAI TENGAH'
    ],
    PERUSAHAAN: 'Koperasi Konsumen Tirta Agung Amuntai',

    PEND: [['gajiPokok', 'Gaji Pokok'], ['lembur', 'Lembur']],
    POT: [['pinjaman', 'Pinjaman'], ['sembako', 'Sembako'], ['simpananWajib', 'Simpanan Wajib'], ['simpananRamadhan', 'Simpanan Ramadhan'],
        ['barang', 'Barang'], ['absen', 'Absen'], ['bpjs', 'BPJS'], ['bpjstk', 'BPJSTK']],

    periode: '',
    rows: [],
    periods: [],
    setting: {},
    ttdDirty: { ketua: false, bendahara: false },
    dirty: false,
    busy: false,
    saya: [],

    _e(s) { return slipGaji._e(s); },
    FIELDS() { return this.PEND.concat(this.POT).map(x => x[0]); },
    rp(n) { n = Math.round(Number(n) || 0); return (n < 0 ? '-Rp' : 'Rp') + Math.abs(n).toLocaleString('id-ID'); },
    fmt(n) { return (n === '' || n === null || n === undefined) ? '' : Math.round(Number(n) || 0).toLocaleString('id-ID'); },
    labelPeriode(p) { p = String(p || ''); return p.length === 6 ? slipGaji.namaBulan(parseInt(p.substring(4), 10)) + ' ' + p.substring(0, 4) : p; },
    _adaIsi(r) { return this.FIELDS().some(f => r[f] !== '' && r[f] !== null && r[f] !== undefined); },
    _hitung(r) {
        let jp = 0, jpot = 0;
        this.PEND.forEach(x => { jp += Number(r[x[0]]) || 0; });
        this.POT.forEach(x => { jpot += Number(r[x[0]]) || 0; });
        return { jp, jpot, diterima: jp - jpot };
    },

    terbilang(n) {
        n = Math.round(Number(n) || 0);
        if (n === 0) return 'Nol';
        const neg = n < 0; n = Math.abs(n);
        const s = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'];
        const f = (x) => {
            if (x < 12) return s[x];
            if (x < 20) return f(x - 10) + ' Belas';
            if (x < 100) return f(Math.floor(x / 10)) + ' Puluh' + (x % 10 ? ' ' + f(x % 10) : '');
            if (x < 200) return 'Seratus' + (x - 100 ? ' ' + f(x - 100) : '');
            if (x < 1000) return f(Math.floor(x / 100)) + ' Ratus' + (x % 100 ? ' ' + f(x % 100) : '');
            if (x < 2000) return 'Seribu' + (x - 1000 ? ' ' + f(x - 1000) : '');
            if (x < 1e6) return f(Math.floor(x / 1e3)) + ' Ribu' + (x % 1e3 ? ' ' + f(x % 1e3) : '');
            if (x < 1e9) return f(Math.floor(x / 1e6)) + ' Juta' + (x % 1e6 ? ' ' + f(x % 1e6) : '');
            if (x < 1e12) return f(Math.floor(x / 1e9)) + ' Miliar' + (x % 1e9 ? ' ' + f(x % 1e9) : '');
            return f(Math.floor(x / 1e12)) + ' Triliun' + (x % 1e12 ? ' ' + f(x % 1e12) : '');
        };
        return (neg ? 'Minus ' : '') + f(n);
    },

    // ---------- CSS lembar slip (dipakai tampilan modal & cetak) ----------
    _slipCss() {
        return `
        .so-slip{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#000;width:100%;max-width:780px;margin:0 auto;background:#fff}
        .so-slip *{box-sizing:border-box}
        .so-kop{padding:6px 4px 14px}.so-kop b{display:block;font-size:17px;letter-spacing:.2px;margin-bottom:5px}
        .so-kop span{display:block;font-size:9.5px;line-height:1.55}
        .so-box{border:1px solid #000}
        .so-title{text-align:center;font-weight:700;font-size:19px;padding:6px 0;border-bottom:1px solid #000}
        .so-meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;padding:14px 20px 12px;font-size:12.5px}
        .so-meta div{display:flex}.so-meta i{font-style:normal;width:92px;flex-shrink:0}.so-meta u{text-decoration:none;margin-right:8px}
        .so-h2{font-weight:700;font-size:15px;padding:6px 20px 8px}
        .so-cols{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid #000}
        .so-col{padding:6px 14px 10px;display:flex;flex-direction:column}.so-col+.so-col{border-left:1px solid #000}
        .so-colh{text-align:center;font-weight:700;text-decoration:underline;margin-bottom:14px}
        .so-col table{width:100%;border-collapse:collapse}.so-col td{padding:2px 0;vertical-align:top;font-size:12.5px}
        .so-col td.l{text-transform:uppercase}.so-col td.c{width:20px;text-align:center}.so-col td.v{text-align:right;white-space:nowrap}
        .so-col .sp{flex:1;min-height:12px}
        .so-tot{display:flex;justify-content:space-between;font-weight:700;padding-top:10px}
        .so-net{display:flex;justify-content:space-between;gap:10px;border-top:1px solid #000;border-bottom:1px solid #000;padding:9px 20px;font-weight:700;font-size:15px}
        .so-terbilang{padding:8px 20px;font-style:italic;font-size:12px}
        .so-sg{display:grid;grid-template-columns:1fr 1fr;padding:14px 40px 10px;text-align:center;font-size:12.5px;gap:10px}
        .so-sg img{display:block;margin:2px auto;height:56px;max-width:180px;object-fit:contain}.so-sg .sp{height:56px}
        .so-sg b{display:block;margin-top:4px}
        @media (max-width:560px){.so-cols{grid-template-columns:1fr}.so-col+.so-col{border-left:none;border-top:1px solid #000}.so-meta{grid-template-columns:1fr}.so-sg{padding:12px 10px}.so-net{font-size:13px}}`;
    },
    _injectCss() {
        if (document.getElementById('so-slip-style')) return;
        const st = document.createElement('style');
        st.id = 'so-slip-style';
        st.textContent = this._slipCss();
        document.head.appendChild(st);
    },

    // ---------- Lembar slip ----------
    slipHtml(r) {
        const s = r.setting || this.setting || {};
        const h = this._hitung(r);
        const baris = (arr) => arr.map(x => {
            const v = r[x[0]];
            return `<tr><td class="l">${this._e(x[1])}</td><td class="c">:</td><td class="v">${(v === '' || v === null || v === undefined) ? '' : this.rp(v)}</td></tr>`;
        }).join('');
        const ttd = (img) => img && /^data:image\/png;base64,/.test(img)
            ? `<img src="${this._e(img)}" alt="Tanda tangan">` : '<div class="sp"></div>';
        return `
        <div class="so-slip">
            <div class="so-kop"><b>${this._e(this.KOP_NAMA)}</b>${this.KOP_BARIS.map(t => `<span>${this._e(t)}</span>`).join('')}</div>
            <div class="so-box">
                <div class="so-title">SLIP GAJI</div>
                <div class="so-meta">
                    <div><i>Nama</i><u>:</u><span>${this._e(r.nama)}</span></div>
                    <div><i>Perusahaan</i><u>:</u><span>${this._e(this.PERUSAHAAN)}</span></div>
                    <div><i>NIK</i><u>:</u><span>${this._e(r.nik)}</span></div>
                    <div><i>Periode</i><u>:</u><span>${this._e(this.labelPeriode(r.periode))}</span></div>
                </div>
                <div class="so-h2">PENDAPATAN KARYAWAN</div>
                <div class="so-cols">
                    <div class="so-col"><div class="so-colh">PENDAPATAN</div>
                        <table>${baris(this.PEND)}</table><div class="sp"></div>
                        <div class="so-tot"><span>TOTAL PENDAPATAN</span><span>: ${this.rp(h.jp)}</span></div></div>
                    <div class="so-col"><div class="so-colh">PEMOTONGAN</div>
                        <table>${baris(this.POT)}</table><div class="sp"></div>
                        <div class="so-tot"><span>TOTAL PEMOTONGAN</span><span>: ${this.rp(h.jpot)}</span></div></div>
                </div>
                <div class="so-net"><span>TOTAL PENDAPATAN DITERIMA KARYAWAN</span><span>: ${this.rp(h.diterima)}</span></div>
                <div class="so-terbilang">Terbilang : ${this._e(this.terbilang(h.diterima))} Rupiah</div>
                <div class="so-sg">
                    <div>Diketahui oleh<br>${this._e(s.ketuaJabatan || 'Ketua')}${ttd(s.ketuaTtd)}<b>${this._e(s.ketuaNama || '')}</b></div>
                    <div>Dikeluarkan oleh<br>${this._e(s.bendaharaJabatan || 'Bendahara')}${ttd(s.bendaharaTtd)}<b>${this._e(s.bendaharaNama || '')}</b></div>
                </div>
            </div>
        </div>`;
    },

    _cetak(htmlBody, judul) {
        const w = window.open('', '_blank');
        if (!w) { toast.error('Pop-up diblokir browser. Izinkan pop-up untuk mencetak.'); return; }
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${this._e(judul)}</title>
            <style>body{margin:0;padding:18px}.so-slip{page-break-after:always;margin-bottom:24px}.so-slip:last-child{page-break-after:auto}@page{margin:10mm}${this._slipCss()}</style></head>
            <body>${htmlBody}<script>window.onload=function(){setTimeout(function(){window.print();},350);};<\/script></body></html>`);
        w.document.close();
    },

    _modalSlip(r) {
        this._injectCss();
        this.closeSlip();
        const el = document.createElement('div');
        el.className = 'sg-modal';
        el.id = 'so-modal';
        el.innerHTML = `
            <div class="sg-modal-box" style="max-width:840px">
                <div class="sg-modal-head"><b>Slip Gaji - ${this._e(this.labelPeriode(r.periode))}</b>
                    <div><button type="button" class="sg-btn sg-btn-sm sg-btn-primary" id="so-print"><i class="fas fa-print"></i> Cetak</button>
                    <button type="button" class="sg-btn sg-btn-sm" id="so-x"><i class="fas fa-times"></i></button></div></div>
                <div class="sg-modal-body">${this.slipHtml(r)}</div>
            </div>`;
        el.addEventListener('click', e => { if (e.target === el) this.closeSlip(); });
        document.body.appendChild(el);
        el.querySelector('#so-x').onclick = () => this.closeSlip();
        el.querySelector('#so-print').onclick = () => this._cetak(this.slipHtml(r), `Slip Gaji ${r.nama} ${this.labelPeriode(r.periode)}`);
    },
    closeSlip() { const el = document.getElementById('so-modal'); if (el) el.remove(); },

    // =====================================================================
    //  KARYAWAN (Outsourcing): hanya menerima lembar slip
    // =====================================================================
    async loadSaya() {
        this.saya = [];
        try {
            const res = await api.getSlipOutsourcingSaya();
            if (res && res.success) this.saya = res.data || [];
        } catch (e) { console.error('Gagal memuat slip outsourcing:', e); }
        return this.saya;
    },
    itemsHtml() {
        return this.saya.map(r => `
            <div class="sg-month">
                <div class="sg-month-ic"><i class="fas fa-file-invoice-dollar"></i></div>
                <div class="sg-month-txt"><b>${this._e(this.labelPeriode(r.periode))}</b></div>
                <button type="button" class="sg-btn sg-btn-primary" onclick="slipOut.openSlip('${this._e(r.id)}')"><i class="fas fa-eye"></i> Lihat</button>
            </div>`).join('');
    },
    openSlip(id) {
        const r = this.saya.find(x => String(x.id) === String(id));
        if (!r) return;
        // sama dengan slip gaji lain: minta kata sandi akun dulu (slip bersifat rahasia)
        slipGaji._mintaPassword(() => this._modalSlip(r));
    },

    // =====================================================================
    //  ADMIN
    // =====================================================================
    _periodeSekarang() { const d = new Date(); return String(d.getFullYear() * 100 + d.getMonth() + 1); },

    async renderAdminTab(body) {
        body.innerHTML = '<div class="sg-card"><i class="fas fa-spinner fa-spin"></i> Memuat data slip outsourcing...</div>';
        const ok = await this.load(this.periode || this._periodeSekarang());
        if (!ok) { body.innerHTML = '<div class="sg-card"><div class="sg-alert sg-alert-err">Gagal memuat data slip outsourcing.</div></div>'; return; }
        this.renderAdmin();
    },

    async load(periode) {
        try {
            const res = await api.getSlipOutsourcingAdmin(periode);
            if (!res || !res.success) { toast.error(this._e((res && res.error) || 'Gagal memuat data')); return false; }
            const d = res.data || {};
            this.periode = d.periode;
            this.rows = d.rows || [];
            this.periods = d.periods || [];
            this.setting = d.setting || {};
            this.ttdDirty = { ketua: false, bendahara: false };
            this.dirty = false;
            return true;
        } catch (e) {
            console.error('Gagal memuat slip outsourcing:', e);
            toast.error('Gagal memuat data slip outsourcing');
            return false;
        }
    },

    _bodyEl() { return document.getElementById('sg-body'); },

    renderAdmin() {
        const body = this._bodyEl();
        if (!body) return;
        this._injectCss();
        const bulan = parseInt(this.periode.substring(4), 10), tahun = parseInt(this.periode.substring(0, 4), 10);
        const now = new Date().getFullYear();
        const ys = []; for (let y = now - 3; y <= now + 1; y++) ys.push(y);
        if (ys.indexOf(tahun) === -1) ys.push(tahun);
        const optB = slipGaji.BULAN.map((n, i) => `<option value="${i + 1}"${i + 1 === bulan ? ' selected' : ''}>${n}</option>`).join('');
        const optT = ys.sort().map(y => `<option value="${y}"${y === tahun ? ' selected' : ''}>${y}</option>`).join('');
        const s = this.setting || {};
        body.innerHTML = `
        <div class="sg-card sg-bar">
            <div style="display:flex;gap:10px;flex-wrap:wrap">
                <label>Bulan<select id="so-bulan" onchange="slipOut.gantiPeriode()">${optB}</select></label>
                <label>Tahun<select id="so-tahun" onchange="slipOut.gantiPeriode()">${optT}</select></label>
            </div>
            <div class="sg-bar-actions">
                <button type="button" class="sg-btn" onclick="slipOut.salinBulanLalu(this)" title="Isi kolom yang masih kosong dengan data bulan sebelumnya"><i class="fas fa-copy"></i> Salin Bulan Lalu</button>
                <button type="button" class="sg-btn" onclick="slipOut.cetakSemua()"><i class="fas fa-print"></i> Cetak Semua</button>
                <button type="button" class="sg-btn sg-btn-primary" id="so-simpan" onclick="slipOut.simpan(this)"><i class="fas fa-save"></i> Simpan</button>
                <button type="button" class="sg-btn sg-btn-primary" onclick="slipOut.kirimSemua(this)"><i class="fas fa-paper-plane"></i> Kirim Semua</button>
            </div>
        </div>
        <div class="sg-alert">Isi komponen gaji tiap karyawan Outsourcing. <b>Jumlah Pendapatan, Jumlah Potongan, dan Diterima dihitung otomatis.</b> Kolom dikosongkan = tidak tampil di slip. Klik <b>Simpan</b> dulu, lalu <b>Kirim</b> supaya slip muncul di menu Slip Gaji karyawan.</div>
        <div class="sg-card">
            <h3 class="sg-h3"><i class="fas fa-signature"></i> Penandatangan Slip</h3>
            <div class="sg-form">
                <label>Jabatan (kiri)<input type="text" id="so-kj" maxlength="60" value="${this._e(s.ketuaJabatan || 'Ketua')}" oninput="slipOut.onSetting()"></label>
                <label>Nama (kiri) - Diketahui oleh<input type="text" id="so-kn" maxlength="100" value="${this._e(s.ketuaNama || '')}" oninput="slipOut.onSetting()"></label>
                <label>Jabatan (kanan)<input type="text" id="so-bj" maxlength="60" value="${this._e(s.bendaharaJabatan || 'Bendahara')}" oninput="slipOut.onSetting()"></label>
                <label>Nama (kanan) - Dikeluarkan oleh<input type="text" id="so-bn" maxlength="100" value="${this._e(s.bendaharaNama || '')}" oninput="slipOut.onSetting()"></label>
            </div>
            <div class="so-ttd-row">
                ${this._ttdBox('ketua', 'Tanda tangan kiri', s.ketuaTtd)}
                ${this._ttdBox('bendahara', 'Tanda tangan kanan', s.bendaharaTtd)}
            </div>
            <p class="sg-note">Tanda tangan bersifat opsional (gambar PNG/JPG, otomatis diperkecil). Pengaturan ini berlaku untuk bulan ini dan otomatis dipakai bulan berikutnya selama tidak diubah.</p>
        </div>
        <div class="sg-card">
            <div class="sg-search"><i class="fas fa-search"></i><input type="text" placeholder="Cari nama / NIK..." oninput="slipOut.cari(this.value)"></div>
            <div id="so-info" class="sg-chips"></div>
            <div class="sg-table-wrap so-wrap"><table class="sg-table so-table">
                <thead><tr>
                    <th>No</th><th>Nama</th>
                    ${this.PEND.map(x => `<th class="r">${this._e(x[1])}</th>`).join('')}<th class="r so-calc">Jml Pendapatan</th>
                    ${this.POT.map(x => `<th class="r">${this._e(x[1])}</th>`).join('')}<th class="r so-calc">Jml Potongan</th><th class="r so-calc">Diterima</th>
                    <th>Status</th><th>Aksi</th>
                </tr></thead>
                <tbody id="so-tbody">${this._tbodyHtml('')}</tbody>
                <tfoot id="so-tfoot"></tfoot>
            </table></div>
        </div>`;
        this._updateTotals();
        this._updateInfo();
    },

    _ttdBox(kind, label, img) {
        const ada = img && /^data:image\/png;base64,/.test(img);
        return `<div class="so-ttd-box">
            <div class="so-ttd-lbl">${this._e(label)}</div>
            <div class="so-ttd-prev" id="so-prev-${kind}">${ada ? `<img src="${this._e(img)}" alt="">` : '<span>Belum ada</span>'}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
                <label class="sg-btn sg-btn-sm" style="cursor:pointer"><i class="fas fa-upload"></i> Pilih gambar
                    <input type="file" accept="image/*" style="display:none" onchange="slipOut.pilihTtd('${kind}', this)"></label>
                <button type="button" class="sg-btn sg-btn-sm" onclick="slipOut.hapusTtd('${kind}')"><i class="fas fa-trash"></i> Hapus</button>
            </div></div>`;
    },

    _tbodyHtml(q) {
        q = String(q || '').toLowerCase().trim();
        const list = this.rows.filter(r => !q || String(r.nama || '').toLowerCase().includes(q) || String(r.nik || '').toLowerCase().includes(q));
        if (!list.length) {
            return `<tr><td colspan="${this.PEND.length + this.POT.length + 7}" class="sg-empty" style="padding:22px">${this.rows.length ? 'Tidak ada hasil pencarian.' : 'Belum ada karyawan berstatus pekerjaan Outsourcing. Atur di Data Karyawan > Edit > Kekaryawanan > Status Pekerjaan.'}</td></tr>`;
        }
        const inp = (r, f) => `<td class="r"><input class="so-in" inputmode="numeric" data-uid="${this._e(r.userId)}" data-f="${f}" value="${this._e(this.fmt(r[f]))}"
            onfocus="slipOut.onFocus(this)" oninput="slipOut.onIn(this)" onblur="slipOut.onBlur(this)"></td>`;
        return list.map((r, i) => {
            const h = this._hitung(r);
            const u = this._e(r.userId);
            return `<tr data-uid="${u}">
                <td>${i + 1}</td>
                <td class="nowrap"><b>${this._e(r.nama)}</b>${r.nonOutsourcing ? ' <span class="sg-chip warn">bukan Outsourcing</span>' : ''}<br><small style="color:#94A3B8">${this._e(r.nik || '')}</small></td>
                ${this.PEND.map(x => inp(r, x[0])).join('')}<td class="r so-calc" id="so-jp-${u}">${this.fmt(h.jp)}</td>
                ${this.POT.map(x => inp(r, x[0])).join('')}<td class="r so-calc" id="so-jpot-${u}">${this.fmt(h.jpot)}</td><td class="r so-calc"><b id="so-dt-${u}">${this.fmt(h.diterima)}</b></td>
                <td id="so-st-${u}">${this._statusChip(r)}</td>
                <td class="nowrap">
                    <button type="button" class="sg-btn sg-btn-sm" title="Pratinjau / Cetak" onclick="slipOut.cetakSatu('${u}')"><i class="fas fa-print"></i></button>
                    <button type="button" class="sg-btn sg-btn-sm" title="${r.status === 'terkirim' ? 'Tarik dari karyawan' : 'Kirim ke karyawan'}" onclick="slipOut.kirimSatu('${u}', ${r.status === 'terkirim' ? 'true' : 'false'}, this)"><i class="fas ${r.status === 'terkirim' ? 'fa-rotate-left' : 'fa-paper-plane'}"></i></button>
                </td></tr>`;
        }).join('');
    },

    _statusChip(r) {
        if (r.status === 'terkirim') return '<span class="sg-chip ok">Terkirim</span>';
        return this._adaIsi(r) ? '<span class="sg-chip warn">Belum dikirim</span>' : '<span class="sg-chip">Kosong</span>';
    },

    cari(q) { const tb = document.getElementById('so-tbody'); if (tb) tb.innerHTML = this._tbodyHtml(q); },

    _row(uid) { return this.rows.find(r => String(r.userId) === String(uid)); },

    onFocus(el) { el.value = String(el.value).replace(/[^\d]/g, ''); },
    onIn(el) {
        el.value = el.value.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '');
        const r = this._row(el.dataset.uid);
        if (!r) return;
        r[el.dataset.f] = el.value === '' ? '' : Number(el.value);
        this.dirty = true;
        this._refreshRow(r);
    },
    onBlur(el) { el.value = this.fmt(el.value === '' ? '' : Number(el.value)); },

    _refreshRow(r) {
        const h = this._hitung(r), u = r.userId;
        const set = (id, v) => { const n = document.getElementById(id); if (n) n.textContent = v; };
        set('so-jp-' + u, this.fmt(h.jp)); set('so-jpot-' + u, this.fmt(h.jpot)); set('so-dt-' + u, this.fmt(h.diterima));
        const st = document.getElementById('so-st-' + u); if (st) st.innerHTML = this._statusChip(r);
        this._updateTotals(); this._updateInfo();
    },

    _updateTotals() {
        const tf = document.getElementById('so-tfoot');
        if (!tf) return;
        const t = {}; this.FIELDS().forEach(f => { t[f] = 0; });
        let jp = 0, jpot = 0;
        this.rows.forEach(r => { this.FIELDS().forEach(f => { t[f] += Number(r[f]) || 0; }); const h = this._hitung(r); jp += h.jp; jpot += h.jpot; });
        tf.innerHTML = `<tr class="so-total"><td colspan="2" class="r"><b>TOTAL</b></td>
            ${this.PEND.map(x => `<td class="r">${this.fmt(t[x[0]])}</td>`).join('')}<td class="r">${this.fmt(jp)}</td>
            ${this.POT.map(x => `<td class="r">${this.fmt(t[x[0]])}</td>`).join('')}<td class="r">${this.fmt(jpot)}</td><td class="r">${this.fmt(jp - jpot)}</td><td></td><td></td></tr>`;
    },

    _updateInfo() {
        const el = document.getElementById('so-info');
        if (!el) return;
        const isi = this.rows.filter(r => this._adaIsi(r)).length;
        const kirim = this.rows.filter(r => r.status === 'terkirim').length;
        el.innerHTML = `<span class="sg-chip">${this.rows.length} karyawan</span><span class="sg-chip warn">${isi} terisi</span><span class="sg-chip ok">${kirim} terkirim</span>${this.dirty ? '<span class="sg-chip" style="background:#FEE2E2;color:#991B1B">Belum disimpan</span>' : ''}`;
    },

    onSetting() {
        const v = (id) => ((document.getElementById(id) || {}).value || '');
        this.setting = Object.assign({}, this.setting, { ketuaJabatan: v('so-kj'), ketuaNama: v('so-kn'), bendaharaJabatan: v('so-bj'), bendaharaNama: v('so-bn') });
        this.dirty = true; this._updateInfo();
    },

    // Gambar tanda tangan: dibaca, diperkecil (maks 300x110), disimpan sebagai PNG kecil
    pilihTtd(kind, input) {
        const f = input.files && input.files[0];
        input.value = '';
        if (!f) return;
        if (!/^image\//.test(f.type)) { toast.error('File harus berupa gambar'); return; }
        const rd = new FileReader();
        rd.onload = () => {
            const img = new Image();
            img.onload = () => {
                let w = 300, h = 110;
                for (let tries = 0; tries < 5; tries++) {
                    const sc = Math.min(w / img.width, h / img.height, 1);
                    const cv = document.createElement('canvas');
                    cv.width = Math.max(1, Math.round(img.width * sc)); cv.height = Math.max(1, Math.round(img.height * sc));
                    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
                    const url = cv.toDataURL('image/png');
                    if (url.length <= 28000) { this._setTtd(kind, url); return; }
                    w = Math.round(w * 0.7); h = Math.round(h * 0.7);
                }
                toast.error('Gambar terlalu detail. Gunakan gambar tanda tangan yang lebih sederhana.');
            };
            img.onerror = () => toast.error('Gambar tidak dapat dibaca');
            img.src = String(rd.result);
        };
        rd.readAsDataURL(f);
    },
    _setTtd(kind, url) {
        this.setting = Object.assign({}, this.setting, kind === 'ketua' ? { ketuaTtd: url } : { bendaharaTtd: url });
        this.ttdDirty[kind] = true; this.dirty = true;
        const p = document.getElementById('so-prev-' + kind);
        if (p) p.innerHTML = url ? `<img src="${this._e(url)}" alt="">` : '<span>Belum ada</span>';
        this._updateInfo();
    },
    hapusTtd(kind) { this._setTtd(kind, ''); },

    async gantiPeriode() {
        const b = (document.getElementById('so-bulan') || {}).value, t = (document.getElementById('so-tahun') || {}).value;
        const baru = String(Number(t) * 100 + Number(b));
        if (baru === this.periode) return;
        if (this.dirty && !confirm('Ada perubahan yang belum disimpan. Pindah periode dan buang perubahan?')) {
            const lama = this.periode;
            const sb = document.getElementById('so-bulan'), st = document.getElementById('so-tahun');
            if (sb) sb.value = String(parseInt(lama.substring(4), 10)); if (st) st.value = lama.substring(0, 4);
            return;
        }
        const body = this._bodyEl();
        if (body) body.innerHTML = '<div class="sg-card"><i class="fas fa-spinner fa-spin"></i> Memuat...</div>';
        if (await this.load(baru)) this.renderAdmin();
        else { this.periode = ''; if (await this.load(this._periodeSekarang())) this.renderAdmin(); }
    },

    async salinBulanLalu(btn) {
        const bulan = parseInt(this.periode.substring(4), 10), tahun = parseInt(this.periode.substring(0, 4), 10);
        const prev = String(bulan === 1 ? (tahun - 1) * 100 + 12 : tahun * 100 + bulan - 1);
        const lama = btn ? btn.innerHTML : '';
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyalin...'; }
        try {
            const res = await api.getSlipOutsourcingAdmin(prev);
            if (!res || !res.success) { toast.error(this._e((res && res.error) || 'Gagal memuat bulan lalu')); return; }
            const byUid = {}; (res.data.rows || []).forEach(r => { byUid[String(r.userId)] = r; });
            let n = 0;
            this.rows.forEach(r => {
                const p = byUid[String(r.userId)];
                if (!p || !this._adaIsi(p)) return;
                let ubah = false;
                this.FIELDS().forEach(f => { if ((r[f] === '' || r[f] === null || r[f] === undefined) && p[f] !== '' && p[f] !== undefined) { r[f] = p[f]; ubah = true; } });
                if (ubah) n++;
            });
            if (!n) { toast.info('Tidak ada kolom kosong yang bisa diisi dari ' + this.labelPeriode(prev)); return; }
            this.dirty = true;
            const q = (document.querySelector('#slip-gaji-root .sg-search input') || {}).value || '';
            const tb = document.getElementById('so-tbody'); if (tb) tb.innerHTML = this._tbodyHtml(q);
            this._updateTotals(); this._updateInfo();
            toast.success(`${n} karyawan diisi dari ${this.labelPeriode(prev)}. Periksa lalu klik Simpan.`);
        } catch (e) {
            console.error(e); toast.error('Gagal menyalin dari bulan lalu');
        } finally {
            if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = lama; }
        }
    },

    async simpan(btn) {
        if (this.busy) return false;
        this.busy = true;
        const lama = btn ? btn.innerHTML : '';
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...'; }
        let ok = false;
        try {
            const s = this.setting || {};
            const setting = { ketuaJabatan: s.ketuaJabatan || 'Ketua', ketuaNama: s.ketuaNama || '', bendaharaJabatan: s.bendaharaJabatan || 'Bendahara', bendaharaNama: s.bendaharaNama || '' };
            if (this.ttdDirty.ketua) setting.ketuaTtd = s.ketuaTtd || '';
            if (this.ttdDirty.bendahara) setting.bendaharaTtd = s.bendaharaTtd || '';
            const f = this.FIELDS();
            const res = await api.saveSlipOutsourcing({
                periode: this.periode,
                rows: this.rows.map(r => { const o = { userId: r.userId }; f.forEach(k => { o[k] = r[k]; }); return o; }),
                setting
            });
            if (res && res.success) {
                toast.success('Data slip outsourcing tersimpan');
                ok = await this.load(this.periode);
                if (ok) this.renderAdmin();
            } else {
                toast.error(this._e((res && res.error) || 'Gagal menyimpan'));
            }
        } catch (e) {
            console.error(e); toast.error('Gagal menyimpan data slip');
        } finally {
            this.busy = false;
            if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = lama; }
        }
        return ok;
    },

    async _kirimApi(payload, btn) {
        if (this.dirty) { const ok = await this.simpan(null); if (!ok) return false; }
        if (this.busy) return false;
        this.busy = true;
        const lama = btn ? btn.innerHTML : '';
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>'; }
        let ok = false;
        try {
            const res = await api.kirimSlipOutsourcing(Object.assign({ periode: this.periode }, payload));
            if (res && res.success) {
                const d = res.data || {};
                toast.success(payload.tarik ? `${d.diproses || 0} slip ditarik dari karyawan.` : `${d.diproses || 0} slip terkirim ke karyawan.${d.dilewati ? ' ' + d.dilewati + ' slip kosong dilewati.' : ''}`);
                ok = true;
                if (await this.load(this.periode)) this.renderAdmin();
            } else {
                toast.error(this._e((res && res.error) || 'Gagal mengirim slip'));
            }
        } catch (e) {
            console.error(e); toast.error('Gagal mengirim slip');
        } finally {
            this.busy = false;
            if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = lama; }
        }
        return ok;
    },

    kirimSatu(uid, tarik, btn) { return this._kirimApi({ userIds: [uid], tarik: !!tarik }, btn); },

    kirimSemua(btn) {
        const n = this.rows.filter(r => this._adaIsi(r)).length;
        if (!n) { toast.warning('Belum ada data gaji yang terisi untuk dikirim'); return; }
        slipGaji._askConfirm({
            title: 'Kirim ke Semua Karyawan?', tone: 'primary', icon: 'fa-paper-plane', okLabel: 'Kirim Semua', loadingLabel: 'Mengirim...',
            msgHtml: `Slip gaji Outsourcing <b>${this._e(this.labelPeriode(this.periode))}</b> (${n} karyawan yang terisi) akan dikirim.<br>Slip langsung muncul di menu Slip Gaji masing-masing karyawan.`,
            action: () => this._kirimApi({ semua: true }, btn)
        });
    },

    _withMeta(r) { return Object.assign({}, r, { periode: this.periode, setting: this.setting }); },

    cetakSatu(uid) {
        const r = this._row(uid);
        if (!r) return;
        if (!this._adaIsi(r)) { toast.warning('Data gaji karyawan ini masih kosong'); return; }
        this._injectCss();
        this._modalSlip(this._withMeta(r));
    },

    cetakSemua() {
        const list = this.rows.filter(r => this._adaIsi(r));
        if (!list.length) { toast.warning('Belum ada data gaji yang terisi untuk dicetak'); return; }
        this._cetak(list.map(r => this.slipHtml(this._withMeta(r))).join(''), `Slip Gaji Outsourcing ${this.labelPeriode(this.periode)}`);
    }
};
window.slipOut = slipOut;

window.slipGaji = slipGaji;
window.initSlipGaji = () => { slipGaji.init(); };

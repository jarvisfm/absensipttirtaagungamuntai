/**
 * Portal Karyawan - Menu KONTRAK (PKWT)
 * Backend: Kontrak.gs
 *
 * ADMIN   : daftar kontrak, tambah, edit (editor bebas seperti Word), cetak, hapus, bagikan ke karyawan,
 *           dan "Konfigurasi Template" (kode isian {{...}}).
 * KARYAWAN: hanya menerima & melihat dokumen miliknya (yang sudah dibagikan admin), bisa unduh/cetak PDF.
 *
 * Editor memakai contenteditable + execCommand (tanpa library luar, jadi tetap jalan saat sinyal jelek).
 * Semua HTML dokumen SELALU lewat kontrak._san() (daftar tag/atribut/gaya yang diizinkan) sebelum
 * disimpan maupun ditampilkan, jadi tidak ada script yang bisa lolos walau datanya dimanipulasi.
 */
const kontrak = {
    mode: 'user',          // 'admin' | 'user'
    view: 'list',          // list | form | tpl-list | tpl-edit | doc
    list: [],
    q: '',
    fStatus: '',
    templates: [],
    form: null,            // data form kontrak yang sedang dibuat/diedit
    emps: [],
    tplEdit: null,
    docData: null,
    loading: false,
    err: '',
    _ctx: null,

    // ── bantuan umum ────────────────────────────────────────
    _e(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    _$(id) { return document.getElementById(id); },
    _root() { return this._$('kontrak-root'); },
    _toast(t, m) { if (typeof toast !== 'undefined' && toast[t]) toast[t](m); },
    BULAN: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
    HARI: ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'],

    _parseDate(v) {
        const s = String(v || '').trim();
        let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
        if (m) return { y: +m[1], m: +m[2], d: +m[3] };
        m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/.exec(s);
        if (m) return { y: +m[3], m: +m[2], d: +m[1] };
        return null;
    },
    _iso(p) { return p ? p.y + '-' + ('0' + p.m).slice(-2) + '-' + ('0' + p.d).slice(-2) : ''; },
    _tgl(v, pendek) {
        const p = this._parseDate(v);
        if (!p) return String(v || '-');
        const b = this.BULAN[p.m - 1];
        return ('0' + p.d).slice(-2) + ' ' + (pendek ? b.slice(0, 3) : b) + ' ' + p.y;
    },
    _hari(p) { return this.HARI[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()]; },
    _rp(n) { return 'Rp. ' + (Math.round(Number(n) || 0)).toLocaleString('id-ID'); },
    _digits(v) { return String(v || '').replace(/[^0-9]/g, ''); },
    _roman(n) { return ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][n] || ''; },
    _title(s) { return String(s).replace(/\b([a-z])/g, c => c.toUpperCase()); },

    terbilang(n) {
        n = Math.floor(Math.abs(Number(n) || 0));
        const s = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
        const f = (x) => {
            if (x < 12) return s[x];
            if (x < 20) return f(x - 10) + ' belas';
            if (x < 100) return f(Math.floor(x / 10)) + ' puluh' + (x % 10 ? ' ' + f(x % 10) : '');
            if (x < 200) return 'seratus' + (x - 100 ? ' ' + f(x - 100) : '');
            if (x < 1000) return f(Math.floor(x / 100)) + ' ratus' + (x % 100 ? ' ' + f(x % 100) : '');
            if (x < 2000) return 'seribu' + (x - 1000 ? ' ' + f(x - 1000) : '');
            if (x < 1e6) return f(Math.floor(x / 1000)) + ' ribu' + (x % 1000 ? ' ' + f(x % 1000) : '');
            if (x < 1e9) return f(Math.floor(x / 1e6)) + ' juta' + (x % 1e6 ? ' ' + f(x % 1e6) : '');
            if (x < 1e12) return f(Math.floor(x / 1e9)) + ' miliar' + (x % 1e9 ? ' ' + f(x % 1e9) : '');
            return String(x);
        };
        return n === 0 ? 'nol' : f(n);
    },

    _isAdminView() {
        let admin = false;
        try { admin = !!(auth.isAdmin && auth.isAdmin()); } catch (e) { admin = false; }
        try { if (admin && window.adminSwitch && adminSwitch.isEmployeeMode && adminSwitch.isEmployeeMode()) admin = false; } catch (e) { /* abaikan */ }
        return admin;
    },

    async _call(action, payload) {
        const r = await api.request(action, { ...(payload || {}), ...api._pbAuth() });
        if (!r || !r.success) throw new Error((r && r.error) || 'Permintaan gagal');
        return r.data;
    },

    // ── kode isian (placeholder) ────────────────────────────
    CODES: [
        ['nomor_kontrak', 'Nomor kontrak'],
        ['hari_surat', 'Hari surat (RABU)'],
        ['tanggal_surat_kata', 'Tanggal surat dengan huruf (SATU)'],
        ['bulan_surat', 'Bulan surat (APRIL)'],
        ['tahun_surat_kata', 'Tahun surat dengan huruf (DUA RIBU DUA PULUH ENAM)'],
        ['tanggal_surat_angka', 'Tanggal surat angka (01-04-2026)'],
        ['tanggal_surat', 'Tanggal surat (01 April 2026)'],
        ['tempat_surat', 'Tempat surat dibuat (Amuntai)'],
        ['nama_karyawan', 'Nama karyawan (Pihak Kedua)'],
        ['nik_karyawan', 'NIK / nomor induk karyawan'],
        ['nik_ktp', 'Nomor KTP'],
        ['jenis_kelamin', 'Jenis kelamin (Laki-laki / Perempuan)'],
        ['tempat_lahir', 'Tempat lahir'],
        ['tanggal_lahir', 'Tanggal lahir (22 Mei 2002)'],
        ['alamat_karyawan', 'Alamat tempat tinggal'],
        ['jabatan', 'Jabatan'],
        ['lokasi_kerja', 'Lokasi penempatan'],
        ['unit_kerja', 'Unit kerja karyawan'],
        ['tanggal_mulai', 'Tanggal mulai kontrak (01 April 2026)'],
        ['tanggal_selesai', 'Tanggal selesai kontrak'],
        ['bulan_mulai', 'Bulan mulai (April)'],
        ['bulan_selesai', 'Bulan selesai (Desember)'],
        ['lama_kontrak', 'Lama kontrak (9 (sembilan) bulan)'],
        ['upah', 'Upah (Rp. 2.607.500)'],
        ['upah_terbilang', 'Upah dengan huruf'],
        ['nama_pihak_pertama', 'Nama penandatangan Pihak Pertama'],
        ['hari_ini', 'Tanggal hari ini (saat dokumen dibuat)']
    ],

    _vars(f) {
        const sp = this._parseDate(f.tanggalSurat) || this._parseDate(f.tanggalMulai) || this._parseDate(new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10));
        const mp = this._parseDate(f.tanggalMulai), ep = this._parseDate(f.tanggalSelesai);
        const e = f.emp || {};
        const jk = String(e.jenisKelamin || '').toUpperCase();
        const upah = Number(this._digits(f.upah)) || 0;
        let lama = '';
        if (mp && ep) {
            const bln = (ep.y - mp.y) * 12 + (ep.m - mp.m) + (ep.d >= mp.d - 1 ? 1 : 0);
            if (bln > 0) lama = bln + ' (' + this.terbilang(bln) + ') bulan';
        }
        const hariIni = this._parseDate(new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10));
        return {
            nomor_kontrak: f.nomor || '',
            hari_surat: sp ? this._hari(sp).toUpperCase() : '',
            tanggal_surat_kata: sp ? this.terbilang(sp.d).toUpperCase() : '',
            bulan_surat: sp ? this.BULAN[sp.m - 1].toUpperCase() : '',
            tahun_surat_kata: sp ? this.terbilang(sp.y).toUpperCase() : '',
            tanggal_surat_angka: sp ? ('0' + sp.d).slice(-2) + '-' + ('0' + sp.m).slice(-2) + '-' + sp.y : '',
            tanggal_surat: sp ? this._tgl(this._iso(sp)) : '',
            tempat_surat: f.tempatSurat || 'Amuntai',
            nama_karyawan: e.nama || '',
            nik_karyawan: e.nik || '',
            nik_ktp: e.ktp || '',
            jenis_kelamin: jk === 'L' || jk.indexOf('LAKI') === 0 ? 'Laki-laki' : (jk === 'P' || jk.indexOf('PEREMPUAN') === 0 ? 'Perempuan' : (e.jenisKelamin || '')),
            tempat_lahir: e.tempatLahir || '',
            tanggal_lahir: this._tgl(e.tanggalLahir || ''),
            alamat_karyawan: e.alamatRumah || '',
            jabatan: f.jabatan || '',
            lokasi_kerja: f.lokasi || '',
            unit_kerja: e.unitKerja || e.unitWilayah || '',
            tanggal_mulai: mp ? this._tgl(f.tanggalMulai) : '',
            tanggal_selesai: ep ? this._tgl(f.tanggalSelesai) : '',
            bulan_mulai: mp ? this.BULAN[mp.m - 1] : '',
            bulan_selesai: ep ? this.BULAN[ep.m - 1] : '',
            lama_kontrak: lama,
            upah: upah ? this._rp(upah) : '',
            upah_terbilang: upah ? this._title(this.terbilang(upah)) + ' Rupiah' : '',
            nama_pihak_pertama: f.pihakPertama || '',
            hari_ini: hariIni ? this._tgl(this._iso(hariIni)) : ''
        };
    },

    _fill(html, vars) {
        return String(html || '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) && vars[k] !== '' ? this._e(vars[k]) : m));
    },

    // ── sanitizer (daftar putih) ────────────────────────────
    _OK_TAGS: ['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'SUB', 'SUP', 'SPAN', 'OL', 'UL', 'LI', 'H1', 'H2', 'H3', 'H4',
        'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'COLGROUP', 'COL', 'HR', 'IMG', 'BLOCKQUOTE'],
    _DROP_TAGS: ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'SVG', 'MATH', 'TEMPLATE', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'NOSCRIPT', 'HEAD', 'TITLE'],
    _FONTS: ['times new roman', 'arial', 'calibri', 'courier new', 'georgia', 'verdana', 'tahoma'],
    _SIZES: { 1: 8, 2: 10, 3: 12, 4: 14, 5: 18, 6: 24, 7: 36 },

    _style(text) {
        const out = [];
        const len = /^(\d+(\.\d+)?(px|pt|em|cm|mm|%)|0)$/;
        String(text || '').split(';').forEach(d => {
            const i = d.indexOf(':');
            if (i < 0) return;
            const p = d.slice(0, i).trim().toLowerCase();
            const v = d.slice(i + 1).trim().toLowerCase();
            if (!v || /url\(|expression|javascript|@import/.test(v)) return;
            if (p === 'text-align') { if (['left', 'right', 'center', 'justify'].indexOf(v) > -1) out.push('text-align:' + v); }
            else if (['margin-left', 'margin-right', 'margin-top', 'margin-bottom', 'text-indent', 'padding-left', 'width', 'height'].indexOf(p) > -1) { if (len.test(v)) out.push(p + ':' + v); }
            else if (p === 'margin' || p === 'padding') { if (v.split(/\s+/).every(x => len.test(x) || x === '0')) out.push(p + ':' + v); }
            else if (p === 'font-size') { const m = /^(\d+(\.\d+)?)(pt|px)$/.exec(v); if (m && +m[1] >= 6 && +m[1] <= 72) out.push('font-size:' + v); }
            else if (p === 'line-height') { if (/^\d+(\.\d+)?$/.test(v) || len.test(v)) out.push('line-height:' + v); }
            else if (p === 'vertical-align') { if (['top', 'middle', 'bottom', 'baseline', 'sub', 'super'].indexOf(v) > -1) out.push('vertical-align:' + v); }
            else if (p === 'color' || p === 'background-color') { if (/^#[0-9a-f]{3,8}$/.test(v) || /^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/.test(v)) out.push(p + ':' + v); }
            else if (p === 'font-family') {
                const first = v.split(',')[0].replace(/["']/g, '').trim();
                if (this._FONTS.indexOf(first) > -1) out.push("font-family:'" + first + "'");
            }
            else if (p === 'font-weight') { if (v === 'bold' || v === 'normal' || /^[1-9]00$/.test(v)) out.push('font-weight:' + v); }
            else if (p === 'font-style') { if (v === 'italic' || v === 'normal') out.push('font-style:' + v); }
            else if (p === 'text-decoration') { if (/^(underline|line-through|none)( (underline|line-through))?$/.test(v)) out.push('text-decoration:' + v); }
            else if (p === 'border' || /^border-(top|bottom|left|right)$/.test(p)) { if (/^(\d+(\.\d+)?(px|pt)\s+)?(solid|dashed|dotted|double|none)(\s+(#[0-9a-f]{3,8}|[a-z]+|rgb\([^)]*\)))?$/.test(v)) out.push(p + ':' + v); }
            else if (p === 'border-collapse') { if (v === 'collapse' || v === 'separate') out.push('border-collapse:' + v); }
            else if (p === 'table-layout') { if (v === 'fixed' || v === 'auto') out.push('table-layout:' + v); }
        });
        return out.join(';');
    },

    _cleanNode(node, doc) {
        const frag = doc.createDocumentFragment();
        Array.from(node.childNodes).forEach(child => {
            if (child.nodeType === 3) { frag.appendChild(doc.createTextNode(child.nodeValue)); return; }
            if (child.nodeType !== 1) return;
            const tag = child.tagName.toUpperCase();
            if (this._DROP_TAGS.indexOf(tag) > -1) return;

            // <font> (hasil execCommand lama) & span bergaya tebal/miring -> bentuk baku
            if (tag === 'FONT') {
                const span = doc.createElement('span');
                const st = [];
                const sz = parseInt(child.getAttribute('size'), 10);
                if (this._SIZES[sz]) st.push('font-size:' + this._SIZES[sz] + 'pt');
                const face = (child.getAttribute('face') || '').split(',')[0].replace(/["']/g, '').trim().toLowerCase();
                if (this._FONTS.indexOf(face) > -1) st.push("font-family:'" + face + "'");
                const col = (child.getAttribute('color') || '').toLowerCase();
                if (/^#[0-9a-f]{3,8}$/.test(col)) st.push('color:' + col);
                const s2 = this._style(child.getAttribute('style'));
                if (s2) st.push(s2);
                if (st.length) span.setAttribute('style', st.join(';'));
                span.appendChild(this._cleanNode(child, doc));
                frag.appendChild(span);
                return;
            }

            const inner = this._cleanNode(child, doc);
            if (this._OK_TAGS.indexOf(tag) === -1) { frag.appendChild(inner); return; }

            const el = doc.createElement(tag.toLowerCase());
            if (tag === 'BR' || tag === 'HR') { frag.appendChild(el); return; }
            let st = this._style(child.getAttribute('style'));
            if (tag === 'SPAN') {
                const raw = (child.getAttribute('style') || '').toLowerCase();
                // font-weight/italic/underline pada span -> tetap boleh lewat _style (bold/italic/underline dipertahankan sebagai gaya)
                if (!st && !inner.childNodes.length) return;
            }
            if (st) el.setAttribute('style', st);
            if (tag === 'OL') {
                const t = child.getAttribute('type');
                if (['1', 'a', 'A', 'i', 'I'].indexOf(t) > -1) el.setAttribute('type', t);
                const sn = parseInt(child.getAttribute('start'), 10);
                if (sn > 0 && sn < 1000) el.setAttribute('start', String(sn));
            } else if (tag === 'TD' || tag === 'TH') {
                ['colspan', 'rowspan'].forEach(a => { const n = parseInt(child.getAttribute(a), 10); if (n > 1 && n <= 20) el.setAttribute(a, String(n)); });
            } else if (tag === 'IMG') {
                const src = child.getAttribute('src') || '';
                if (!/^assets\/[A-Za-z0-9_\-./]+$/.test(src)) return;
                el.setAttribute('src', src);
                el.setAttribute('alt', (child.getAttribute('alt') || '').slice(0, 100));
                frag.appendChild(el);
                return;
            } else if (tag === 'DIV') {
                if ((child.getAttribute('class') || '').split(/\s+/).indexOf('kt-pb') > -1) el.setAttribute('class', 'kt-pb');
            }
            el.appendChild(inner);
            frag.appendChild(el);
        });
        return frag;
    },

    _san(html) {
        const doc = new DOMParser().parseFromString('<body>' + String(html || '') + '</body>', 'text/html');
        const holder = doc.createElement('div');
        holder.appendChild(this._cleanNode(doc.body, doc));
        return holder.innerHTML;
    },

    _kosong(html) { return !String(html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim(); },

    // ── siklus ──────────────────────────────────────────────
    async init() {
        const root = this._root();
        if (!root) return;
        this.mode = this._isAdminView() ? 'admin' : 'user';
        this.view = 'list';
        this.err = '';
        this._renderLoading();
        await this._muatList();
        this.render();
    },

    _renderLoading() {
        const r = this._root();
        if (r) r.innerHTML = this._hero() + '<div class="kt-empty"><i class="fas fa-spinner fa-spin"></i><p>Memuat data kontrak...</p></div>';
    },

    async _muatList() {
        try {
            this.list = await this._call(this.mode === 'admin' ? 'getKontrakAdminList' : 'getKontrakSaya');
            this.err = '';
        } catch (e) {
            this.err = e.message || 'Gagal memuat data kontrak';
            this.list = [];
        }
    },

    _hero(sub, kembali) {
        const judul = this.mode === 'admin' ? 'Kontrak' : 'Riwayat Kontrak Kerja';
        const deskripsi = sub || (this.mode === 'admin'
            ? 'Buat, edit, cetak, dan bagikan dokumen PKWT karyawan.'
            : 'Dokumen kontrak kerja Anda yang sudah dibagikan oleh Kepegawaian.');
        return `<div class="kt-hero"><div class="kt-hero-ic"><i class="fas fa-file-signature"></i></div>
            <div class="kt-hero-tx"><h2>${this._e(judul)}</h2><p>${this._e(deskripsi)}</p></div>${kembali || ''}</div>`;
    },

    render() {
        const r = this._root();
        if (!r) return;
        if (this.view === 'form') return this._renderForm();
        if (this.view === 'tpl-list') return this._renderTplList();
        if (this.view === 'tpl-edit') return this._renderTplEdit();
        if (this.view === 'doc') return this._renderDoc();
        r.innerHTML = this.mode === 'admin' ? this._listAdmin() : this._listUser();
    },

    go(v) {
        this.view = v;
        this.render();
        const r = this._root();
        if (r && r.scrollIntoView) r.scrollIntoView({ block: 'start' });
    },

    async kembaliList() {
        this.view = 'list';
        this._renderLoading();
        await this._muatList();
        this.render();
    },

    // ── status chip ─────────────────────────────────────────
    _statusChip(c) {
        const m = { aktif: ['Aktif', 'ok'], akan_berakhir: ['Akan Berakhir', 'warn'], berakhir: ['Berakhir', 'bad'], belum_mulai: ['Belum Mulai', 'info'] };
        const x = m[c.status] || ['-', 'off'];
        const extra = c.status === 'akan_berakhir' && c.sisaHari != null ? ` (${c.sisaHari} hari)` : '';
        return `<span class="kt-chip ${x[1]}">${x[0]}${extra}</span>`;
    },

    // ── KARYAWAN: daftar & dokumen ──────────────────────────
    _listUser() {
        if (this.err) return this._hero() + `<div class="kt-empty"><i class="fas fa-triangle-exclamation"></i><p>${this._e(this.err)}</p><button class="kt-btn" onclick="kontrak.init()"><i class="fas fa-rotate"></i> Coba lagi</button></div>`;
        if (!this.list.length) return this._hero() + '<div class="kt-empty"><i class="fas fa-folder-open"></i><p>Belum ada dokumen kontrak yang dibagikan kepada Anda.</p></div>';
        return this._hero() + `<div class="kt-ulist">${this.list.map(c => `
            <div class="kt-ucard">
                <div class="kt-ucard-ic"><i class="fas fa-file-lines"></i></div>
                <div class="kt-ucard-b">
                    <div class="kt-ucard-top"><b>No. ${this._e(c.nomor)}</b>${this._statusChip(c)}</div>
                    <div class="kt-sub">Masa Kerja: ${this._e(this._tgl(c.tanggalMulai, true))} s/d ${this._e(this._tgl(c.tanggalSelesai, true))}</div>
                    ${c.jabatan ? `<div class="kt-sub">${this._e(c.jabatan)}${c.lokasi ? ' &bull; ' + this._e(c.lokasi) : ''}</div>` : ''}
                </div>
                <button class="kt-btn pri" onclick="kontrak.lihat('${this._e(c.id)}')"><i class="fas fa-eye"></i> Lihat</button>
            </div>`).join('')}</div>`;
    },

    async lihat(id) {
        try {
            this.docData = await this._call('getKontrakDoc', { id });
            this.view = 'doc';
            this.render();
        } catch (e) { this._toast('error', e.message); }
    },

    _renderDoc() {
        const d = this.docData;
        const back = `<button class="kt-btn hero" onclick="kontrak.${this.mode === 'admin' ? 'kembaliList' : 'init'}()"><i class="fas fa-arrow-left"></i> Kembali</button>`;
        this._root().innerHTML = this._hero('No. ' + d.nomor, back) + `
            <div class="kt-bar"><div class="kt-bar-tx">${this._statusChip(d)} <span class="kt-sub">${this._e(d.userNama)} &bull; ${this._e(this._tgl(d.tanggalMulai, true))} s/d ${this._e(this._tgl(d.tanggalSelesai, true))}</span></div>
                <button class="kt-btn pri" onclick="kontrak.cetakDoc()"><i class="fas fa-file-pdf"></i> Unduh / Cetak PDF</button></div>
            <div class="kt-stage"><div class="kt-paper" id="kt-paper-view"><div class="kt-doc">${this._san(d.isi)}</div></div></div>`;
        this._fitPapers();
    },

    cetakDoc() { this._cetak(this.docData.isi, 'Kontrak ' + this.docData.nomor); },

    // ── ADMIN: daftar ───────────────────────────────────────
    _filtered() {
        const q = this.q.trim().toLowerCase();
        return this.list.filter(c => {
            if (this.fStatus && c.status !== this.fStatus) return false;
            if (!q) return true;
            return (c.userNama + ' ' + c.nomor + ' ' + c.userNik + ' ' + c.jabatan).toLowerCase().indexOf(q) > -1;
        });
    },

    _listAdmin() {
        const aksi = `<div class="kt-hero-acts"><button class="kt-btn hero" onclick="kontrak.bukaTemplates()"><i class="fas fa-gear"></i> Konfigurasi Template</button>
            <button class="kt-btn hero solid" onclick="kontrak.baru()"><i class="fas fa-plus"></i> Tambah Kontrak</button></div>`;
        const arr = this._filtered();
        const n = (s) => this.list.filter(c => c.status === s).length;
        return this._hero(null, aksi) + `
            <div class="kt-stats">
                <div class="kt-stat"><b>${this.list.length}</b><small>Total kontrak</small></div>
                <div class="kt-stat ok"><b>${n('aktif')}</b><small>Aktif</small></div>
                <div class="kt-stat warn"><b>${n('akan_berakhir')}</b><small>Akan berakhir (&le; 30 hari)</small></div>
                <div class="kt-stat bad"><b>${n('berakhir')}</b><small>Berakhir</small></div>
            </div>
            <div class="kt-card kt-filter">
                <div class="kt-search"><i class="fas fa-magnifying-glass"></i><input type="text" placeholder="Cari nama, NIK, nomor, jabatan..." value="${this._e(this.q)}" oninput="kontrak.setQ(this.value)"></div>
                <select onchange="kontrak.setStatus(this.value)">
                    <option value="">Semua Status</option>
                    ${[['aktif', 'Aktif'], ['akan_berakhir', 'Akan Berakhir'], ['berakhir', 'Berakhir'], ['belum_mulai', 'Belum Mulai']].map(s => `<option value="${s[0]}"${this.fStatus === s[0] ? ' selected' : ''}>${s[1]}</option>`).join('')}
                </select>
            </div>
            ${this.err ? `<div class="kt-empty"><i class="fas fa-triangle-exclamation"></i><p>${this._e(this.err)}</p><button class="kt-btn" onclick="kontrak.init()">Coba lagi</button></div>` : ''}
            <div id="kt-rows" class="kt-rows">${this._rows(arr)}</div>`;
    },

    _rows(arr) {
        if (!arr.length) return '<div class="kt-empty"><i class="fas fa-folder-open"></i><p>' + (this.list.length ? 'Tidak ada kontrak yang cocok.' : 'Belum ada kontrak. Klik "Tambah Kontrak" untuk membuat PKWT pertama.') + '</p></div>';
        return arr.map(c => `
            <div class="kt-row">
                <div class="kt-row-ic"><i class="fas fa-file-lines"></i></div>
                <div class="kt-row-b">
                    <div class="kt-row-t"><b>${this._e(c.userNama)}</b> <small>(${this._e(c.userNik || '-')})</small></div>
                    <div class="kt-row-m">${c.jabatan ? `<span class="kt-chip info">${this._e(c.jabatan)}</span>` : ''}${c.lokasi ? `<span class="kt-chip off">${this._e(c.lokasi)}</span>` : ''}
                        <span class="kt-chip off">${this._e(c.jenis)}</span>${c.dibagikan ? '<span class="kt-chip ok"><i class="fas fa-paper-plane"></i> Dibagikan</span>' : '<span class="kt-chip warn">Belum dibagikan</span>'}</div>
                    <div class="kt-sub">No. ${this._e(c.nomor)} &bull; ${this._e(this._tgl(c.tanggalMulai, true))} s/d ${this._e(this._tgl(c.tanggalSelesai, true))}</div>
                </div>
                <div class="kt-row-s">${this._statusChip(c)}</div>
                <div class="kt-row-a">
                    <button class="kt-ib" title="Cetak" onclick="kontrak.cetakId('${this._e(c.id)}')"><i class="fas fa-print"></i></button>
                    <button class="kt-ib" title="${c.dibagikan ? 'Tarik dari karyawan' : 'Bagikan ke karyawan'}" onclick="kontrak.toggleBagikan('${this._e(c.id)}', ${c.dibagikan ? 'false' : 'true'})"><i class="fas ${c.dibagikan ? 'fa-eye-slash' : 'fa-paper-plane'}"></i></button>
                    <button class="kt-ib ed" title="Edit" onclick="kontrak.edit('${this._e(c.id)}')"><i class="fas fa-pen-to-square"></i></button>
                    <button class="kt-ib del" title="Hapus" onclick="kontrak.hapus('${this._e(c.id)}')"><i class="fas fa-trash"></i></button>
                </div>
            </div>`).join('');
    },

    setQ(v) { this.q = v; const el = this._$('kt-rows'); if (el) el.innerHTML = this._rows(this._filtered()); },
    setStatus(v) { this.fStatus = v; const el = this._$('kt-rows'); if (el) el.innerHTML = this._rows(this._filtered()); },

    async cetakId(id) {
        try {
            const d = await this._call('getKontrakDoc', { id });
            this._cetak(d.isi, 'Kontrak ' + d.nomor);
        } catch (e) { this._toast('error', e.message); }
    },

    async toggleBagikan(id, bagikan) {
        const ok = await this._confirm({
            judul: bagikan ? 'Bagikan ke karyawan?' : 'Tarik dari karyawan?',
            pesan: bagikan ? 'Dokumen akan tampil di menu Kontrak milik karyawan dan notifikasi dikirim.' : 'Dokumen tidak akan terlihat lagi oleh karyawan.',
            ok: bagikan ? 'Bagikan' : 'Tarik'
        });
        if (!ok) return;
        try {
            await this._call('setKontrakShare', { id, bagikan });
            this._toast('success', bagikan ? 'Dokumen dibagikan ke karyawan.' : 'Dokumen ditarik dari karyawan.');
            await this._muatList();
            this.render();
        } catch (e) { this._toast('error', e.message); }
    },

    async hapus(id) {
        const c = this.list.filter(x => x.id === id)[0];
        const ok = await this._confirm({ judul: 'Hapus kontrak?', pesan: `Kontrak No. ${c ? c.nomor : ''} atas nama ${c ? c.userNama : ''} akan dihapus permanen beserta isi dokumennya.`, ok: 'Hapus', bad: true });
        if (!ok) return;
        try {
            await this._call('deleteKontrak', { id });
            this._toast('success', 'Kontrak dihapus.');
            await this._muatList();
            this.render();
        } catch (e) { this._toast('error', e.message); }
    },

    // ── ADMIN: form + editor ────────────────────────────────
    async _muatBahanForm(tahun) {
        const d = await this._call('getKontrakFormData', { tahun: String(tahun) });
        this.emps = d.karyawan || [];
        return d;
    },

    async _muatTemplates() {
        this.templates = await this._call('getKontrakTemplates');
        if (!this.templates.length) {
            // pertama kali: pasang template bawaan (PKWT standar dari dokumen contoh)
            await this._call('saveKontrakTemplate', { nama: 'PKWT Standar', jenis: 'PKWT', isi: this.DEFAULT_TEMPLATE });
            this.templates = await this._call('getKontrakTemplates');
        }
    },

    async baru() {
        try {
            this._renderLoading();
            const tahun = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
            const [bahan] = await Promise.all([this._muatBahanForm(tahun), this._muatTemplates()]);
            const hari = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
            this.form = {
                id: '', emp: null, userId: '', nomor: this._nomorOtomatis(bahan.nomorBerikut, hari),
                tanggalMulai: '', tanggalSelesai: '', tanggalSurat: hari, tempatSurat: 'Amuntai',
                jabatan: '', lokasi: '', upah: '', templateId: this.templates[0] ? this.templates[0].id : '',
                pihakPertama: (function () { try { return localStorage.getItem('kt_pihak1') || 'M. Azemi'; } catch (e) { return 'M. Azemi'; } })(),
                bagikan: false, isi: ''
            };
            this.view = 'form';
            this.render();
        } catch (e) {
            this._toast('error', e.message);
            this.kembaliList();
        }
    },

    _nomorOtomatis(no, tglIso) {
        const p = this._parseDate(tglIso);
        return ('00' + no).slice(-3) + '/PKWT/KKTAA/' + this._roman(p.m) + '/' + p.y;
    },

    async edit(id) {
        try {
            this._renderLoading();
            const [d] = await Promise.all([this._call('getKontrakDoc', { id }), this._muatBahanForm(new Date().getFullYear()), this._muatTemplates()]);
            const emp = this.emps.filter(e => e.id === d.userId)[0] || { id: d.userId, nama: d.userNama, nik: d.userNik };
            this.form = {
                id: d.id, emp, userId: d.userId, nomor: d.nomor, tanggalMulai: d.tanggalMulai, tanggalSelesai: d.tanggalSelesai,
                tanggalSurat: d.tanggalMulai, tempatSurat: 'Amuntai', jabatan: d.jabatan, lokasi: d.lokasi, upah: d.upah,
                templateId: d.templateId || (this.templates[0] ? this.templates[0].id : ''),
                pihakPertama: (function () { try { return localStorage.getItem('kt_pihak1') || 'M. Azemi'; } catch (e) { return 'M. Azemi'; } })(),
                bagikan: d.dibagikan, isi: this._san(d.isi)
            };
            this.view = 'form';
            this.render();
        } catch (e) {
            this._toast('error', e.message);
            this.kembaliList();
        }
    },

    _renderForm() {
        const f = this.form;
        const editing = !!f.id;
        const back = `<button class="kt-btn hero" onclick="kontrak.batalForm()"><i class="fas fa-arrow-left"></i> Kembali</button>`;
        this._root().innerHTML = this._hero(editing ? 'Ubah data dan isi dokumen PKWT.' : 'Isi data kontrak, buat dokumen dari template, lalu sunting bebas seperti Word.', back) + `
        <div class="kt-card kt-formcard">
            <h3 class="kt-h3"><i class="fas fa-clipboard-list"></i> Data Kontrak</h3>
            <div class="kt-grid">
                <div class="kt-f kt-span2"><label>Karyawan (Pihak Kedua)</label>
                    <input type="text" id="kt-f-emp" list="kt-dl-emp" placeholder="Ketik nama / NIK karyawan..." value="${f.emp ? this._e(f.emp.nama + ' — ' + (f.emp.nik || '')) : ''}" ${editing ? 'disabled' : ''} onchange="kontrak.pilihKaryawan(this.value)">
                    <datalist id="kt-dl-emp">${this.emps.map(e => `<option value="${this._e(e.nama + ' — ' + (e.nik || ''))}"></option>`).join('')}</datalist></div>
                <div class="kt-f"><label>Nomor Kontrak</label><input type="text" id="kt-f-nomor" value="${this._e(f.nomor)}" oninput="kontrak.setF('nomor', this.value)"></div>
                <div class="kt-f"><label>Template</label>
                    <select id="kt-f-tpl" onchange="kontrak.setF('templateId', this.value)">${this.templates.map(t => `<option value="${this._e(t.id)}"${String(t.id) === String(f.templateId) ? ' selected' : ''}>${this._e(t.nama)}</option>`).join('')}</select></div>
                <div class="kt-f"><label>Jabatan</label><input type="text" id="kt-f-jabatan" value="${this._e(f.jabatan)}" oninput="kontrak.setF('jabatan', this.value)"></div>
                <div class="kt-f"><label>Lokasi Penempatan</label><input type="text" id="kt-f-lokasi" value="${this._e(f.lokasi)}" oninput="kontrak.setF('lokasi', this.value)"></div>
                <div class="kt-f"><label>Tanggal Mulai</label><input type="date" id="kt-f-mulai" value="${this._e(f.tanggalMulai)}" onchange="kontrak.setF('tanggalMulai', this.value)"></div>
                <div class="kt-f"><label>Tanggal Selesai</label><input type="date" id="kt-f-selesai" value="${this._e(f.tanggalSelesai)}" onchange="kontrak.setF('tanggalSelesai', this.value)"></div>
                <div class="kt-f"><label>Tanggal Surat</label><input type="date" value="${this._e(f.tanggalSurat)}" onchange="kontrak.setF('tanggalSurat', this.value)"></div>
                <div class="kt-f"><label>Tempat Surat</label><input type="text" value="${this._e(f.tempatSurat)}" oninput="kontrak.setF('tempatSurat', this.value)"></div>
                <div class="kt-f"><label>Upah per Bulan (Rp)</label><input type="text" inputmode="numeric" id="kt-f-upah" value="${f.upah ? Number(this._digits(f.upah)).toLocaleString('id-ID') : ''}" oninput="kontrak.setUpah(this)"></div>
                <div class="kt-f"><label>Penandatangan Pihak Pertama</label><input type="text" value="${this._e(f.pihakPertama)}" oninput="kontrak.setF('pihakPertama', this.value)"></div>
            </div>
            <div class="kt-acts">
                <button class="kt-btn pri" onclick="kontrak.buatDokumen()"><i class="fas fa-wand-magic-sparkles"></i> ${f.isi ? 'Isi Ulang Dokumen dari Template' : 'Buat Dokumen dari Template'}</button>
                <span class="kt-sub">Data di atas dimasukkan ke kode isian template. Setelah itu dokumen bebas Anda ketik/ubah di editor.</span>
            </div>
        </div>
        <div class="kt-card kt-formcard">
            <h3 class="kt-h3"><i class="fas fa-file-pen"></i> Isi Dokumen</h3>
            ${this._editorHtml('kt-ed-doc')}
        </div>
        <div class="kt-savebar">
            <label class="kt-chk"><input type="checkbox" id="kt-f-bagikan" ${f.bagikan ? 'checked' : ''} onchange="kontrak.setF('bagikan', this.checked)"> Bagikan ke karyawan (tampil di menu Kontrak & kirim notifikasi)</label>
            <div class="kt-acts" style="margin:0">
                <button class="kt-btn" onclick="kontrak.batalForm()">Batal</button>
                <button class="kt-btn" onclick="kontrak.pratinjau()"><i class="fas fa-print"></i> Pratinjau / Cetak</button>
                <button class="kt-btn ok" id="kt-simpan" onclick="kontrak.simpan()"><i class="fas fa-floppy-disk"></i> Simpan</button>
            </div>
        </div>`;
        this._edSet('kt-ed-doc', f.isi);
        this._fitPapers();
    },

    setF(k, v) { this.form[k] = v; },
    setUpah(el) {
        const d = this._digits(el.value);
        this.form.upah = d;
        el.value = d ? Number(d).toLocaleString('id-ID') : '';
    },

    pilihKaryawan(label) {
        const e = this.emps.filter(x => (x.nama + ' — ' + (x.nik || '')) === label)[0];
        if (!e) { this.form.emp = null; this.form.userId = ''; return; }
        const f = this.form;
        f.emp = e; f.userId = e.id;
        if (!f.jabatan) f.jabatan = e.jabatan || '';
        if (!f.lokasi) f.lokasi = e.unitWilayah || e.unitKerja || '';
        if (!f.upah && e.gajiPokok) f.upah = this._digits(e.gajiPokok);
        ['jabatan', 'lokasi'].forEach(k => { const el = this._$('kt-f-' + k); if (el) el.value = f[k]; });
        const up = this._$('kt-f-upah'); if (up) up.value = f.upah ? Number(f.upah).toLocaleString('id-ID') : '';
    },

    async buatDokumen() {
        const f = this.form;
        if (!f.userId) { this._toast('error', 'Pilih karyawan dulu.'); return; }
        if (!f.tanggalMulai || !f.tanggalSelesai) { this._toast('error', 'Isi tanggal mulai dan selesai kontrak.'); return; }
        const adaIsi = !this._kosong(this._edGet('kt-ed-doc'));
        if (adaIsi) {
            const ok = await this._confirm({ judul: 'Isi ulang dokumen?', pesan: 'Seluruh isi dokumen di editor akan diganti dengan hasil template. Perubahan manual yang belum disimpan akan hilang.', ok: 'Isi Ulang' });
            if (!ok) return;
        }
        try {
            const t = await this._call('getKontrakTemplate', { id: f.templateId });
            const vars = this._vars(f);
            f.isi = this._san(this._fill(this._san(t.isi), vars));
            this._edSet('kt-ed-doc', f.isi);
            try { localStorage.setItem('kt_pihak1', f.pihakPertama || ''); } catch (e) { /* abaikan */ }
            const sisa = (f.isi.match(/\{\{[a-z0-9_]+\}\}/gi) || []);
            this._toast(sisa.length ? 'info' : 'success', sisa.length ? 'Dokumen dibuat. Masih ada kode isian kosong: ' + [...new Set(sisa)].slice(0, 4).join(', ') : 'Dokumen dibuat dari template.');
        } catch (e) { this._toast('error', e.message); }
    },

    pratinjau() {
        const html = this._edGet('kt-ed-doc');
        if (this._kosong(html)) { this._toast('error', 'Dokumen masih kosong.'); return; }
        this._cetak(html, 'Pratinjau Kontrak ' + (this.form.nomor || ''));
    },

    async simpan() {
        const f = this.form;
        const isi = this._edGet('kt-ed-doc');
        if (!f.userId) { this._toast('error', 'Pilih karyawan.'); return; }
        if (this._kosong(isi)) { this._toast('error', 'Isi dokumen masih kosong. Klik "Buat Dokumen dari Template" atau ketik langsung.'); return; }
        const btn = this._$('kt-simpan');
        if (btn) btn.disabled = true;
        try {
            await this._call('saveKontrak', {
                id: f.id, nomor: f.nomor, userId: f.userId, jabatan: f.jabatan, lokasi: f.lokasi,
                tanggalMulai: f.tanggalMulai, tanggalSelesai: f.tanggalSelesai, upah: f.upah, templateId: f.templateId,
                jenis: 'PKWT', bagikan: !!f.bagikan, isi
            });
            this._toast('success', f.id ? 'Kontrak diperbarui.' : 'Kontrak disimpan.');
            await this.kembaliList();
        } catch (e) {
            this._toast('error', e.message);
            if (btn) btn.disabled = false;
        }
    },

    async batalForm() {
        const isi = this.form && this._edGet('kt-ed-doc');
        if (isi && !this._kosong(isi) && (!this.form.id)) {
            const ok = await this._confirm({ judul: 'Tutup tanpa menyimpan?', pesan: 'Dokumen yang belum disimpan akan hilang.', ok: 'Tutup' });
            if (!ok) return;
        }
        this.kembaliList();
    },

    // ── ADMIN: template ─────────────────────────────────────
    async bukaTemplates() {
        try {
            this._renderLoading();
            await this._muatTemplates();
            this.view = 'tpl-list';
            this.render();
        } catch (e) { this._toast('error', e.message); this.kembaliList(); }
    },

    _renderTplList() {
        const back = `<button class="kt-btn hero" onclick="kontrak.kembaliList()"><i class="fas fa-arrow-left"></i> Kembali</button>`;
        this._root().innerHTML = this._hero('Template dokumen dengan kode isian {{...}} yang terisi otomatis dari data karyawan.', back) + `
            <div class="kt-bar"><div class="kt-bar-tx"><b>Konfigurasi Template</b></div>
                <button class="kt-btn pri" onclick="kontrak.tplBaru()"><i class="fas fa-plus"></i> Template Baru</button></div>
            <div class="kt-rows">${this.templates.map(t => `
                <div class="kt-row">
                    <div class="kt-row-ic"><i class="fas fa-file-code"></i></div>
                    <div class="kt-row-b"><div class="kt-row-t"><b>${this._e(t.nama)}</b></div>
                        <div class="kt-sub">${this._e(t.jenis)} &bull; diubah ${this._e(this._tgl(String(t.updatedAt).slice(0, 10), true))}${t.updatedBy ? ' oleh ' + this._e(t.updatedBy) : ''}</div></div>
                    <div class="kt-row-a">
                        <button class="kt-ib ed" title="Edit" onclick="kontrak.tplEditBuka('${this._e(t.id)}')"><i class="fas fa-pen-to-square"></i></button>
                        <button class="kt-ib" title="Duplikat" onclick="kontrak.tplDuplikat('${this._e(t.id)}')"><i class="fas fa-copy"></i></button>
                        <button class="kt-ib del" title="Hapus" onclick="kontrak.tplHapus('${this._e(t.id)}')"><i class="fas fa-trash"></i></button>
                    </div>
                </div>`).join('')}</div>`;
    },

    tplBaru() {
        this.tplEdit = { id: '', nama: '', isi: this.DEFAULT_TEMPLATE };
        this.view = 'tpl-edit';
        this.render();
    },

    async tplEditBuka(id) {
        try {
            const t = await this._call('getKontrakTemplate', { id });
            this.tplEdit = { id: t.id, nama: t.nama, isi: this._san(t.isi) };
            this.view = 'tpl-edit';
            this.render();
        } catch (e) { this._toast('error', e.message); }
    },

    async tplDuplikat(id) {
        try {
            const t = await this._call('getKontrakTemplate', { id });
            await this._call('saveKontrakTemplate', { nama: t.nama + ' (salinan)', jenis: t.jenis, isi: t.isi });
            this._toast('success', 'Template diduplikat.');
            await this.bukaTemplates();
        } catch (e) { this._toast('error', e.message); }
    },

    async tplHapus(id) {
        if (this.templates.length <= 1) { this._toast('error', 'Minimal harus ada 1 template.'); return; }
        const ok = await this._confirm({ judul: 'Hapus template?', pesan: 'Kontrak yang sudah dibuat tidak terpengaruh.', ok: 'Hapus', bad: true });
        if (!ok) return;
        try {
            await this._call('deleteKontrakTemplate', { id });
            this._toast('success', 'Template dihapus.');
            await this.bukaTemplates();
        } catch (e) { this._toast('error', e.message); }
    },

    _renderTplEdit() {
        const t = this.tplEdit;
        const back = `<button class="kt-btn hero" onclick="kontrak.bukaTemplates()"><i class="fas fa-arrow-left"></i> Kembali</button>`;
        this._root().innerHTML = this._hero(t.id ? 'Edit Template Kontrak (PKWT)' : 'Template Kontrak Baru', back) + `
        <div class="kt-card kt-formcard">
            <div class="kt-f"><label>Nama Template</label><input type="text" id="kt-tpl-nama" value="${this._e(t.nama)}" placeholder="mis. PKWT Standar"></div>
            ${this._editorHtml('kt-ed-tpl', { kode: true })}
            <div class="kt-codes"><div class="kt-codes-h"><i class="fas fa-code"></i> Kamus Kode (Placeholder)</div>
                <p class="kt-sub">Klik kode untuk menyisipkannya di posisi kursor. Gunakan kode apa adanya, jangan ubah sebagian hurufnya (mis. menebalkan separuh kode).</p>
                <div class="kt-code-list">${this.CODES.map(c => `<button type="button" class="kt-code" onmousedown="event.preventDefault()" onclick="kontrak.sisipKode('${c[0]}')"><code>{{${c[0]}}}</code><span>${this._e(c[1])}</span></button>`).join('')}</div>
            </div>
            <div class="kt-acts"><button class="kt-btn" onclick="kontrak.bukaTemplates()">Batal</button>
                <button class="kt-btn ok" id="kt-tpl-simpan" onclick="kontrak.tplSimpan()"><i class="fas fa-floppy-disk"></i> Simpan Perubahan</button></div>
        </div>`;
        this._edSet('kt-ed-tpl', t.isi);
        this._fitPapers();
    },

    sisipKode(k) {
        const ed = this._$('kt-ed-tpl');
        if (!ed) return;
        this._focusRestore(ed);
        try { document.execCommand('insertText', false, '{{' + k + '}}'); } catch (e) { /* abaikan */ }
    },

    async tplSimpan() {
        const t = this.tplEdit;
        const nama = (this._$('kt-tpl-nama').value || '').trim();
        const isi = this._edGet('kt-ed-tpl');
        if (!nama) { this._toast('error', 'Nama template wajib diisi.'); return; }
        if (this._kosong(isi)) { this._toast('error', 'Isi template kosong.'); return; }
        const btn = this._$('kt-tpl-simpan'); if (btn) btn.disabled = true;
        try {
            await this._call('saveKontrakTemplate', { id: t.id, nama, jenis: 'PKWT', isi });
            this._toast('success', 'Template disimpan.');
            await this.bukaTemplates();
        } catch (e) { this._toast('error', e.message); if (btn) btn.disabled = false; }
    },

    // ── EDITOR (mirip Word) ─────────────────────────────────
    _btn(cmd, title, inner) {
        return `<button type="button" class="kt-tb-btn" data-kt-cmd="${cmd}" title="${title}" aria-label="${title}" tabindex="-1">${inner}</button>`;
    },

    _editorHtml(id, opt) {
        opt = opt || {};
        const b = (c, t, i) => this._btn(c, t, i);
        const sizes = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36].map(n => `<option value="${n}"${n === 12 ? ' selected' : ''}>${n}</option>`).join('');
        return `
        <div class="kt-ed" data-ed="${id}">
            <div class="kt-tb" role="toolbar" aria-label="Format dokumen">
                ${b('undo', 'Urungkan (Ctrl+Z)', '<i class="fas fa-rotate-left"></i>')}${b('redo', 'Ulangi (Ctrl+Y)', '<i class="fas fa-rotate-right"></i>')}
                <span class="kt-sep"></span>
                <select class="kt-tsel" data-kt-sel="block" title="Gaya paragraf"><option value="p">Paragraf</option><option value="h1">Judul 1</option><option value="h2">Judul 2</option><option value="h3">Judul 3</option></select>
                <select class="kt-tsel" data-kt-sel="font" title="Jenis huruf"><option value="Times New Roman">Times New Roman</option><option value="Arial">Arial</option><option value="Calibri">Calibri</option><option value="Courier New">Courier New</option></select>
                <select class="kt-tsel narrow" data-kt-sel="size" title="Ukuran huruf (pt)">${sizes}</select>
                <span class="kt-sep"></span>
                ${b('bold', 'Tebal (Ctrl+B)', '<b>B</b>')}${b('italic', 'Miring (Ctrl+I)', '<i>I</i>')}${b('underline', 'Garis bawah (Ctrl+U)', '<u>U</u>')}${b('strikeThrough', 'Coret', '<s>S</s>')}
                <label class="kt-tb-btn kt-color" title="Warna huruf"><i class="fas fa-font"></i><input type="color" data-kt-color="1" value="#000000"></label>
                <span class="kt-sep"></span>
                ${b('justifyLeft', 'Rata kiri', '<i class="fas fa-align-left"></i>')}${b('justifyCenter', 'Rata tengah', '<i class="fas fa-align-center"></i>')}${b('justifyRight', 'Rata kanan', '<i class="fas fa-align-right"></i>')}${b('justifyFull', 'Rata kiri-kanan', '<i class="fas fa-align-justify"></i>')}
                <span class="kt-sep"></span>
                <select class="kt-tsel narrow" data-kt-sel="list" title="Daftar bernomor / poin"><option value="">Daftar</option><option value="1">1. 2. 3.</option><option value="a">a. b. c.</option><option value="A">A. B. C.</option><option value="i">i. ii. iii.</option><option value="I">I. II. III.</option><option value="ul">&bull; Poin</option></select>
                ${b('outdent', 'Kurangi menjorok (Shift+Tab)', '<i class="fas fa-outdent"></i>')}${b('indent', 'Tambah menjorok (Tab)', '<i class="fas fa-indent"></i>')}
                <span class="kt-sep"></span>
                ${b('table', 'Sisipkan tabel', '<i class="fas fa-table"></i>')}${b('rowAdd', 'Tambah baris tabel', '<i class="fas fa-plus"></i><small>baris</small>')}${b('rowDel', 'Hapus baris tabel', '<i class="fas fa-minus"></i><small>baris</small>')}${b('colAdd', 'Tambah kolom tabel', '<i class="fas fa-plus"></i><small>kolom</small>')}${b('colDel', 'Hapus kolom tabel', '<i class="fas fa-minus"></i><small>kolom</small>')}${b('tblBorder', 'Garis tabel (nyala/mati)', '<i class="fas fa-border-all"></i>')}${b('tblDel', 'Hapus tabel', '<i class="fas fa-trash-can"></i>')}
                <span class="kt-sep"></span>
                ${b('hr', 'Garis pemisah', '<i class="fas fa-minus"></i>')}${b('pagebreak', 'Halaman baru', '<i class="fas fa-file-circle-plus"></i>')}${b('clear', 'Hapus format', '<i class="fas fa-eraser"></i>')}
            </div>
            <div class="kt-stage"><div class="kt-paper" data-paper="1"><div id="${id}" class="kt-doc kt-editable" contenteditable="true" spellcheck="true" role="textbox" aria-multiline="true"></div></div></div>
            <div class="kt-edfoot"><span id="${id}-count">0 kata</span><span>Tips: Tab = menjorok, Ctrl+Z = urungkan. Tempel dari Word tetap mempertahankan huruf tebal, daftar, dan tabel.</span></div>
        </div>`;
    },

    _edSet(id, html) {
        const el = this._$(id);
        if (!el) return;
        el.innerHTML = this._san(html) || '<p><br></p>';
        this._count(el);
    },

    _edGet(id) {
        const el = this._$(id);
        if (!el) return '';
        let html = this._san(el.innerHTML);
        const kosongBlok = '(?:<br>|\\s|&nbsp;)*';
        html = html.replace(new RegExp('^(?:<p>' + kosongBlok + '</p>|<br>|\\s)+', 'i'), '').replace(new RegExp('(?:<p>' + kosongBlok + '</p>|<br>|\\s)+$', 'i'), '');
        return this._kosong(html) && !/<(img|table|hr)\b/i.test(html) ? '' : html;
    },

    _count(el) {
        const c = this._$(el.id + '-count');
        if (c) c.textContent = ((el.innerText || '').trim().split(/\s+/).filter(Boolean).length) + ' kata';
    },

    _sel: null,
    _saveSel() {
        const s = window.getSelection && window.getSelection();
        if (!s || !s.rangeCount) return;
        const n = s.anchorNode && (s.anchorNode.nodeType === 3 ? s.anchorNode.parentNode : s.anchorNode);
        const ed = n && n.closest ? n.closest('.kt-editable') : null;
        if (ed) this._sel = { ed, range: s.getRangeAt(0).cloneRange() };
    },
    _focusRestore(ed) {
        ed.focus();
        if (this._sel && this._sel.ed === ed) {
            const s = window.getSelection();
            s.removeAllRanges();
            s.addRange(this._sel.range);
        }
    },
    _cellOf(ed) {
        const s = window.getSelection();
        let n = s && s.anchorNode;
        if (n && n.nodeType === 3) n = n.parentNode;
        const td = n && n.closest ? n.closest('td,th') : null;
        return td && ed.contains(td) ? td : null;
    },

    _ask(judul, nilai, info) {
        return new Promise(resolve => {
            const ov = document.createElement('div');
            ov.className = 'kt-ov';
            ov.innerHTML = `<div class="kt-dlg"><h3>${this._e(judul)}</h3><p>${this._e(info || '')}</p><input type="text" id="kt-ask-i" value="${this._e(nilai || '')}">
                <div class="kt-acts"><button class="kt-btn" id="kt-ask-x">Batal</button><button class="kt-btn pri" id="kt-ask-ok">OK</button></div></div>`;
            document.body.appendChild(ov);
            const i = ov.querySelector('#kt-ask-i'); i.focus(); i.select();
            const done = v => { ov.remove(); resolve(v); };
            ov.querySelector('#kt-ask-x').onclick = () => done(null);
            ov.querySelector('#kt-ask-ok').onclick = () => done(i.value);
            i.onkeydown = e => { if (e.key === 'Enter') done(i.value); if (e.key === 'Escape') done(null); };
        });
    },

    _confirm(o) {
        return new Promise(resolve => {
            const ov = document.createElement('div');
            ov.className = 'kt-ov';
            ov.innerHTML = `<div class="kt-dlg"><h3>${this._e(o.judul)}</h3><p>${this._e(o.pesan || '')}</p>
                <div class="kt-acts"><button class="kt-btn" id="kt-c-x">Batal</button><button class="kt-btn ${o.bad ? 'bad' : 'pri'}" id="kt-c-ok">${this._e(o.ok || 'OK')}</button></div></div>`;
            document.body.appendChild(ov);
            ov.querySelector('#kt-c-x').onclick = () => { ov.remove(); resolve(false); };
            ov.querySelector('#kt-c-ok').onclick = () => { ov.remove(); resolve(true); };
        });
    },

    async _perintah(ed, cmd) {
        this._focusRestore(ed);
        const x = (c, v) => { try { return document.execCommand(c, false, v); } catch (e) { return false; } };
        x('styleWithCSS', false);
        switch (cmd) {
            case 'undo': case 'redo': case 'bold': case 'italic': case 'underline': case 'strikeThrough':
            case 'insertOrderedList': case 'insertUnorderedList':
                x(cmd); break;
            case 'justifyLeft': case 'justifyCenter': case 'justifyRight': case 'justifyFull':
            case 'indent': case 'outdent':
                x('styleWithCSS', true); x(cmd); x('styleWithCSS', false); break;
            case 'hr': x('insertHorizontalRule'); break;
            case 'pagebreak': x('insertHTML', '<div class="kt-pb"></div><p><br></p>'); break;
            case 'clear': x('removeFormat'); break;
            case 'table': {
                const v = await this._ask('Sisipkan Tabel', '3x3', 'Isi jumlah baris x kolom, mis. 3x3');
                if (!v) return;
                const m = /^\s*(\d{1,2})\s*[xX*, ]\s*(\d{1,2})\s*$/.exec(v);
                if (!m) { this._toast('error', 'Format harus baris x kolom, mis. 3x3'); return; }
                const r = Math.min(+m[1], 30), c = Math.min(+m[2], 10);
                const cell = '<td style="border:1px solid #000;padding:3pt 5pt"><br></td>';
                this._focusRestore(ed);
                x('insertHTML', '<table style="width:100%;border-collapse:collapse"><tbody>' + ('<tr>' + cell.repeat(c) + '</tr>').repeat(r) + '</tbody></table><p><br></p>');
                break;
            }
            case 'rowAdd': case 'rowDel': case 'colAdd': case 'colDel': case 'tblBorder': case 'tblDel': this._tabelOp(ed, cmd); break;
        }
        this._count(ed);
        this._saveSel();
    },

    _tabelOp(ed, op) {
        const td = this._cellOf(ed);
        if (!td) { this._toast('info', 'Letakkan kursor di dalam sel tabel dulu.'); return; }
        const tr = td.parentNode, table = td.closest('table');
        const idx = td.cellIndex;
        if (op === 'rowAdd') {
            const nr = tr.cloneNode(true);
            nr.querySelectorAll('td,th').forEach(c => { c.innerHTML = '<br>'; c.removeAttribute('colspan'); c.removeAttribute('rowspan'); });
            tr.parentNode.insertBefore(nr, tr.nextSibling);
        } else if (op === 'rowDel') {
            if (table.rows.length <= 1) table.remove(); else tr.remove();
        } else if (op === 'colAdd') {
            Array.from(table.rows).forEach(r => {
                const ref = r.cells[idx] || r.cells[r.cells.length - 1];
                if (!ref) return;
                const nc = ref.cloneNode(false); nc.innerHTML = '<br>'; nc.removeAttribute('colspan');
                r.insertBefore(nc, ref.nextSibling);
            });
        } else if (op === 'colDel') {
            Array.from(table.rows).forEach(r => { if (r.cells[idx]) r.cells[idx].remove(); });
            if (!table.rows[0] || !table.rows[0].cells.length) table.remove();
        } else if (op === 'tblBorder') {
            const cells = table.querySelectorAll('td,th');
            const on = !(cells[0] && /border:\s*1px/.test(cells[0].getAttribute('style') || ''));
            cells.forEach(c => {
                let st = (c.getAttribute('style') || '').replace(/border[^;]*;?/g, '').replace(/;+$/, '');
                if (on) st += (st ? ';' : '') + 'border:1px solid #000';
                c.setAttribute('style', st);
            });
        } else if (op === 'tblDel') {
            table.remove();
        }
    },

    _fontSize(ed, pt) {
        this._focusRestore(ed);
        try { document.execCommand('styleWithCSS', false, false); document.execCommand('fontSize', false, '7'); } catch (e) { return; }
        ed.querySelectorAll('font[size="7"]').forEach(f => {
            const sp = document.createElement('span');
            sp.style.fontSize = pt + 'pt';
            while (f.firstChild) sp.appendChild(f.firstChild);
            f.parentNode.replaceChild(sp, f);
        });
        this._count(ed);
    },

    _listType(ed, v) {
        this._focusRestore(ed);
        const x = (c) => { try { document.execCommand(c, false, null); } catch (e) { /* abaikan */ } };
        const s = window.getSelection();
        let n = s && s.anchorNode; if (n && n.nodeType === 3) n = n.parentNode;
        let list = n && n.closest ? n.closest('ol,ul') : null;
        if (v === 'ul') {
            if (!list || list.tagName !== 'UL') x('insertUnorderedList');
            return;
        }
        if (!list || list.tagName !== 'OL') { x('insertOrderedList'); n = window.getSelection().anchorNode; if (n && n.nodeType === 3) n = n.parentNode; list = n && n.closest ? n.closest('ol') : null; }
        if (list && list.tagName === 'OL') list.setAttribute('type', v);
    },

    _bound: false,
    _bind() {
        if (this._bound) return;
        this._bound = true;
        const edOf = (el) => { const w = el.closest('.kt-ed'); return w ? w.querySelector('.kt-editable') : null; };

        document.addEventListener('mousedown', (e) => {
            const b = e.target.closest && e.target.closest('.kt-tb-btn');
            if (!b || b.classList.contains('kt-color')) return;
            e.preventDefault();
            const ed = edOf(b);
            if (ed) this._perintah(ed, b.getAttribute('data-kt-cmd'));
        });
        document.addEventListener('change', (e) => {
            const t = e.target;
            if (!t.closest || !t.closest('.kt-tb')) return;
            const ed = edOf(t);
            if (!ed) return;
            if (t.dataset.ktSel === 'block') { this._focusRestore(ed); try { document.execCommand('formatBlock', false, '<' + t.value + '>'); } catch (er) { /* abaikan */ } }
            else if (t.dataset.ktSel === 'font') { this._focusRestore(ed); try { document.execCommand('styleWithCSS', false, true); document.execCommand('fontName', false, t.value); document.execCommand('styleWithCSS', false, false); } catch (er) { /* abaikan */ } }
            else if (t.dataset.ktSel === 'size') this._fontSize(ed, t.value);
            else if (t.dataset.ktSel === 'list') { if (t.value) this._listType(ed, t.value); t.value = ''; }
            else if (t.dataset.ktColor) { this._focusRestore(ed); try { document.execCommand('styleWithCSS', false, true); document.execCommand('foreColor', false, t.value); document.execCommand('styleWithCSS', false, false); } catch (er) { /* abaikan */ } }
            this._count(ed);
        });
        document.addEventListener('selectionchange', () => this._saveSel());
        document.addEventListener('input', (e) => { const t = e.target; if (t.classList && t.classList.contains('kt-editable')) this._count(t); });

        document.addEventListener('keydown', (e) => {
            const t = e.target;
            if (!(t.classList && t.classList.contains('kt-editable'))) return;
            if (e.key === 'Tab') {
                e.preventDefault();
                const s = window.getSelection();
                let n = s && s.anchorNode; if (n && n.nodeType === 3) n = n.parentNode;
                const dalamList = n && n.closest && n.closest('li');
                try { document.execCommand(e.shiftKey ? 'outdent' : 'indent', false, null); } catch (er) { /* abaikan */ }
                if (!dalamList && !e.shiftKey) { /* indent blok biasa sudah ditangani execCommand */ }
            }
        });

        // Tempel: pertahankan format dasar (tebal/daftar/tabel) tapi lewat sanitizer
        document.addEventListener('paste', (e) => {
            const t = e.target;
            if (!(t.closest && t.closest('.kt-editable'))) return;
            e.preventDefault();
            const cd = e.clipboardData || window.clipboardData;
            const html = cd.getData('text/html');
            const text = cd.getData('text/plain') || '';
            let ins;
            if (html && /<(p|b|strong|i|u|ol|ul|li|table|h\d|span|div)\b/i.test(html)) ins = this._san(html.replace(/<!--[\s\S]*?-->/g, ''));
            else ins = text.split(/\r?\n/).map(l => '<p>' + (this._e(l) || '<br>') + '</p>').join('');
            try { document.execCommand('insertHTML', false, ins); } catch (er) { /* abaikan */ }
        });
    },

    // ── kertas: skala pada layar kecil ──────────────────────
    _fitPapers() {
        const stages = document.querySelectorAll('#kontrak-root .kt-stage');
        stages.forEach(st => {
            const paper = st.querySelector('.kt-paper');
            if (!paper) return;
            const lebar = st.clientWidth - 16;
            const z = lebar > 0 && lebar < 816 ? (lebar / 816) : 1;
            paper.style.zoom = z < 1 ? z.toFixed(3) : '';
        });
    },

    // ── cetak ───────────────────────────────────────────────
    PRINT_CSS: `@page{size:215.9mm 330.2mm;margin:25.4mm}
*{box-sizing:border-box}body{margin:0;background:#fff}
.kt-doc{font-family:'Times New Roman',Times,serif;font-size:12pt;line-height:1.15;color:#000;text-align:justify}
.kt-doc p{margin:0 0 8pt;orphans:3;widows:3}.kt-doc h1{font-size:16pt;text-align:center;margin:0 0 8pt}.kt-doc h2{font-size:14pt;margin:0 0 8pt}.kt-doc h3{font-size:12.5pt;margin:0 0 8pt}
.kt-doc ol,.kt-doc ul{margin:0 0 8pt;padding-left:36pt}.kt-doc ol ol,.kt-doc ul ul,.kt-doc ol ul,.kt-doc ul ol{margin:4pt 0 0}
.kt-doc li{margin:0 0 4pt;text-align:justify}.kt-doc table{border-collapse:collapse}.kt-doc td,.kt-doc th{padding:2pt 4pt;vertical-align:top}
.kt-doc hr{border:0;border-top:2px solid #000;margin:6pt 0}.kt-doc .kt-pb{break-after:page;page-break-after:always;height:0}
.kt-doc img{max-width:100%}.kt-doc tr{page-break-inside:avoid}
.bar{position:fixed;top:0;left:0;right:0;z-index:9;display:flex;gap:10px;justify-content:flex-end;padding:10px 24px;background:rgba(255,255,255,.96);border-bottom:1px solid #e5e7eb;font-family:Arial,sans-serif}
.bar button{padding:8px 20px;border:0;border-radius:8px;color:#fff;font-weight:600;cursor:pointer}
@media screen{body{padding:70px 0 30px;background:#e5e7eb}.kt-doc{width:215.9mm;min-height:330.2mm;margin:0 auto;padding:25.4mm;background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.18)}}
@media print{.bar{display:none!important}}`,

    _cetak(html, judul) {
        const w = window.open('', '_blank');
        if (!w) { this._toast('error', 'Popup diblokir browser. Izinkan popup lalu coba lagi.'); return; }
        const base = new URL('.', location.href).href;
        const isi = this._san(html).replace(/src="assets\//g, 'src="' + base + 'assets/');
        w.document.open();
        w.document.write(`<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><title>${this._e(judul)}</title><style>${this.PRINT_CSS}</style></head><body>
            <div class="bar"><button style="background:#6b7280" onclick="window.close()">Tutup</button><button style="background:#0d6efd" onclick="window.print()">Cetak / Simpan PDF</button></div>
            <div class="kt-doc">${isi}</div>
            <script>window.onload=function(){setTimeout(function(){window.print();},400);};<\/script></body></html>`);
        w.document.close();
    },

    DEFAULT_TEMPLATE: "<table style=\"width:100%\"><tbody><tr><td style=\"width:15%;vertical-align:middle\"><img src=\"assets/logo-koperasi.jpg\" alt=\"Logo\" style=\"width:70px\"></td><td style=\"width:85%;text-align:center;vertical-align:middle\"><p style=\"text-align:center;margin-bottom:0\"><strong><span style=\"font-size:15pt\">KOPERASI KONSUMEN TIRTA AGUNG AMUNTAI</span></strong></p><p style=\"text-align:center;margin-bottom:0\"><span style=\"font-size:10pt\">Badan Hukum Nomor : 021/BH/IX/1996 Tgl 12 Juni 1996</span></p><p style=\"text-align:center;margin-bottom:0\"><span style=\"font-size:10pt\">Perubahan Anggaran Dasar Nomor : AHU-0000406.AH.01.39.TAHUN 2026</span></p><p style=\"text-align:center;margin-bottom:0\"><span style=\"font-size:10pt\">Alamat : Jalan Palang Merah No.319 A Kelurahan Murung Sari Amuntai Tengah</span></p></td></tr></tbody></table>\n<hr>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong><span style=\"font-size:14pt\"><u>PERJANJIAN KERJA WAKTU TERTENTU</u></span></strong></p>\n<p style=\"text-align:center;margin-bottom:6pt\">Nomor : {{nomor_kontrak}}</p>\n<p>Pada hari ini <strong>{{hari_surat}}</strong>, tanggal <strong>{{tanggal_surat_kata}}</strong> bulan <strong>{{bulan_surat}}</strong> tahun <strong>{{tahun_surat_kata}} ({{tanggal_surat_angka}})</strong>, yang bertanda tangan dibawah ini:</p>\n<ol type=\"I\">\n<li><strong>Koperasi Konsumen Tirta Agung Amuntai</strong>, suatu badan hukum yang didirikan berdasarkan ketentuan hukum yang berlaku di Negara Kesatuan Republik Indonesia, dengan kantor berkedudukan di Amuntai, Jalan Palang Merah No. 319 A dalam hal ini diwakili oleh <strong>{{nama_pihak_pertama}}</strong> selaku kuasa dari Pengurus berdasarkan Surat Keputusan Nomor 01/DP/KKKTB/2024 tentang Pengurus dan Pengawas Koperasi Konsumen Tirta Agung Amuntai (selanjutnya disebut sebagai <strong>“Pihak Pertama”</strong>)</li>\n<li><strong>{{nama_karyawan}},</strong> {{jenis_kelamin}}, Lahir di {{tempat_lahir}}, {{tanggal_lahir}}, bertempat tinggal di {{alamat_karyawan}}, pemegang Kartu Tanda Penduduk (KTP) nomor: {{nik_ktp}} dalam hal ini bertindak untuk dan atas nama diri sendiri (selanjutnya disebut sebagai <strong>“Pihak Kedua”</strong>)</li>\n</ol>\n<p>Pihak Pertama dan Pihak Ke dua secara sendiri-sendiri disebut sebagai “<strong>Pihak</strong>” dan secara bersama-sama disebut sebagai “<strong>Para Pihak</strong>”.</p>\n<p><strong>Bahwa</strong> Para Pihak sepakat membuat Perjanjian Kerja atas dasar tersedianya pekerjaan pada kegiatan Operasional PT. Tirta Agung Amuntai (Perseroda) yang selanjutnya disebut sebagai “<strong>Mitra Kerja Pihak Pertama</strong>”.</p>\n<p><strong>Bahwa</strong>, Para Pihak sepakat mengadakan Perjanjian Kerja berdasarkan Surat Perintah Kerja dari Mitra Kerja Pihak Pertama Nomor: 01/SPK-PDAM/I/2025 dan Nomor: 02/SPK-KKKTB/2025 tanggal 2 Januari 2025.</p>\n<p><strong>Bahwa, Pihak Pertama</strong> memerlukan jasa pekerja untuk melakukan pekerjaan sebagai {{jabatan}} di PT. Tirta Agung Amuntai (Perseroda) dan <strong>Pihak Kedua</strong> bersedia untuk memenuhi kebutuhan <strong>Pihak Pertama</strong> tersebut.</p>\n<p><strong>Bahwa,</strong> apabila selama jangka waktu berlakunya Perjanjian Kerja ini pekerjaan pada perusahaan yang menjadi <strong>Mitra Kerja Pihak Pertama</strong> tidak tersedia lagi dan/atau telah selesai, maka Perjanjian Kerja ini akan dianggap berakhir.</p>\n<p>Berdasarkan hal-hal tersebut diatas, bertempat di Kantor Koperasi Konsumen Tirta Agung Amuntai, <strong>Para Pihak</strong> sepakat mengadakan Perjanjian Kerja dengan ketentuan-ketentuan seperti tertera dalam pasal berikut ini:</p>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 1</strong></p><p style=\"text-align:center\"><strong>WAKTU PERJANJIAN</strong></p>\n<p>Perjanjian Kerja ini dibuat terhitung mulai tanggal {{tanggal_mulai}} s/d tanggal {{tanggal_selesai}}.</p>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 2</strong></p><p style=\"text-align:center\"><strong>PENEMPATAN DAN TUGAS</strong></p>\n<ol type=\"1\">\n<li><strong>Pihak Kedua</strong> bersedia ditempatkan oleh <strong>Pihak Pertama</strong> untuk bekerja di perusahaan yang menjadi <strong>Mitra Kerja Pihak Pertama,</strong> sesuai dengan penempatan yang ditetapkan oleh <strong>Pihak Pertama</strong> dengan ketentuan sebagai berikut:\n<ol type=\"a\">\n<li>Jabatan : {{jabatan}}</li>\n<li>Lokasi : {{lokasi_kerja}}</li>\n</ol></li>\n<li>Tugas-tugas <strong>Pihak Kedua</strong> selanjutnya akan ditentukan oleh <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong> sesuai dengan kebutuhan yang diperlukan.</li>\n<li><strong>Pihak Kedua</strong> bersedia dipindah tugaskan dan bersedia bekerja dengan sistem kerja yang berlaku di lingkungan kerja <strong>Mitra Kerja Pihak Pertama</strong>.</li>\n<li><strong>Pihak Kedua</strong> akan melaksanakan tugas pekerjaannya dengan sebaik-baiknya serta mematuhi petunjuk-petunjuk atasan pada lingkungan kerja <strong>Mitra Kerja Pihak Pertama.</strong></li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 3</strong></p><p style=\"text-align:center\"><strong>HUBUNGAN KERJA DENGAN PIHAK LAIN</strong></p>\n<ol type=\"1\">\n<li><strong>Pihak Kedua</strong> menyatakan selama hubungan kerja berlangsung dengan <strong>Pihak Pertama</strong> bahwa dirinya tidak terikat hubungan kerja atau sedang dalam hubungan kerja dengan pihak lain.</li>\n<li>Apabila <strong>Pihak Kedua</strong> ternyata bekerja atau sedang terikat hubungan kerja dengan pihak lain, maka <strong>Pihak Pertama</strong> berhak mengakhiri hubungan kerja dengan <strong>Pihak Kedua</strong> dan <strong>Pihak Kedua</strong> dapat menerima pengakhiran hubungan kerja ini.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 4</strong></p><p style=\"text-align:center\"><strong>PENGUPAHAN</strong></p>\n<p>Selama jangka waktu Perjanjian Kerja ini, dari bulan {{bulan_mulai}} sampai dengan bulan {{bulan_selesai}} <strong>Pihak Pertama</strong> memberikan Upah kepada <strong>Pihak Kedua</strong> sebesar <strong>{{upah}} ({{upah_terbilang}})</strong>. Upah tersebut akan menjadi objek pajak, sesuai dengan peraturan perpajakan yang berlaku di Republik Indonesia. Untuk hal upah lembur dan lainnya disesuaikan dengan peraturan yang berlaku pada PT. Tirta Agung Amuntai (Perseroda) selaku <strong>Mitra Kerja Pihak Pertama.</strong></p>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 5</strong></p><p style=\"text-align:center\"><strong>TATA CARA PEMBAYARAN UPAH</strong></p>\n<ol type=\"1\">\n<li>Dalam pembayaran upah sebagaimana dimaksud dalam Pasal 4, <strong>Pihak Pertama</strong> akan memberikan pada <strong>Pihak kedua</strong> setiap tanggal 25 pada bulan yang bersangkutan. Apabila tanggal tersebut jatuh pada hari libur untuk <strong>Pihak Kedua</strong>, maka akan dibayar pada hari sebelumnya.</li>\n<li>Cara Pembayaran upah sebagaimana dimaksud pada pasal 5 ayat 1 dilakukan dengan cara transfer melalui Bank BRI dengan nomor rekening atas nama <strong>Pihak Kedua</strong>.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 6</strong></p><p style=\"text-align:center\"><strong>WAKTU KERJA DAN ISTIRAHAT</strong></p>\n<ol type=\"1\">\n<li>Pengaturan Waktu Kerja dan Istirahat disesuaikan dengan ketentuan yang berlaku di <strong>Mitra Kerja Pihak Pertama.</strong></li>\n<li>Apabila <strong>Pihak Kedua</strong> terlambat absen dan atau melanggar waktu kerja yang telah ditentukan, maka <strong>Pihak Pertama</strong> berhak memberlakukan pemotongan upah yang besarnya diatur menyesuaikan dengan aturan yang berlaku di <strong>Mitra Kerja Pihak Pertama</strong> dan akan masuk ke kas <strong>Mitra Kerja Pihak Pertama</strong>.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 7</strong></p><p style=\"text-align:center\"><strong>TATA TERTIB</strong></p>\n<p>Dalam melaksanakan tugas sehari-hari <strong>Pihak Kedua</strong> wajib melaksanakan dengan sebaik-baiknya dengan penuh tanggung jawab serta memperhatikan petunjuk pimpinan dari <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong> sesuai dengan ketentuan yang ada dalam perusahaan, sebagai berikut :</p>\n<ol type=\"a\">\n<li><strong>Pihak Kedua</strong> wajib menjaga harta milik <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>, nama baik dan dengan penuh tanggung jawab;</li>\n<li>Dapat menyimpan rahasia perusahaan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>;</li>\n<li>Harus menghindarkan diri dalam perbuatan pemborosan dan tindakan-tindakan lain yang merugikan perusahaan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>;</li>\n<li>Dilarang memanfaatkan jabatan/pekerjaan untuk memanipulasi pembayaran, melaksanakan pekerjaan diluar kepentingan perusahaan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong> untuk kepentingan pribadi;</li>\n<li>Wajib mentaati tata tertib lainnya sesuai dengan operasional perusahaan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong> yang berlaku, dan ketentuan-ketentuan lain yang dikeluarkan oleh Pimpinan Perusahaan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 8</strong></p><p style=\"text-align:center\"><strong>MEMELIHARA INVENTARIS</strong></p>\n<ol type=\"1\">\n<li><strong>Pihak Kedua</strong> wajib memelihara dan menggunakannya dengan penuh tanggung jawab atas alat-alat kerja serta inventaris yang dikenakan oleh <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>.</li>\n<li>Dalam menggunakan alat-alat kerja, <strong>Pihak Kedua</strong> harus mengindahkan petunjuk-petunjuk yang diarahkan oleh pimpinan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>.</li>\n</ol>\n<p>Apabila selesai Perjanjian Kerja ini dan tidak di perpanjang, atau terjadi pemutusan hubungan kerja sebelum berakhir Perjanjian Kerja, <strong>Pihak Kedua</strong> wajib mengembalikan semua alat-alat kerja/inventaris dalam keadaan baik dan terpelihara.</p>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 9</strong></p><p style=\"text-align:center\"><strong>KESEHATAN DAN KESELAMATAN KERJA</strong></p>\n<ol type=\"1\">\n<li>Dalam melaksanakan tugas pekerjaannya, <strong>Pihak Kedua</strong> wajib menjaga dan memelihara kesehatan / keselamatan diri, teman-teman kerja serta perusahaan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>.</li>\n<li><strong>Pihak Kedua</strong> wajib melaporkan kepada Pimpinan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong> dalam terjadinya kecelakaan kerja maupun adanya hak-hak yang dapat mengakibatkan kecelakaan kerja.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 10</strong></p><p style=\"text-align:center\"><strong>BENEFIT DAN FASILITAS LAINNYA</strong></p>\n<ol type=\"1\">\n<li><strong>Pihak Pertama</strong> mengikutsertakan <strong>Pihak Kedua</strong> beserta keluarga inti (satu orang istri/suami dan dua orang anak) dalam program Badan Penyelenggara Jaminan Sosial (BPJS) Kesehatan sesuai ketentuan peraturan perundangan yang berlaku.</li>\n<li><strong>Pihak Pertama</strong> mengikutsertakan <strong>Pihak Kedua</strong> dalam program Badan Penyelenggara Jaminan Sosial (BPJS) Ketenagakerjaan sesuai ketentuan peraturan perundangan yang berlaku.</li>\n<li><strong>Pihak Pertama</strong> akan membayar Tunjangan Hari Raya yang besarnya ditetapkan sesuai dengan ketentuan ketenagakerjaan yang berlaku.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 11</strong></p><p style=\"text-align:center\"><strong>MANGKIR</strong></p>\n<ol type=\"1\">\n<li>Dalam hal <strong>Pihak Kedua</strong> tidak masuk bekerja tanpa alasan yang sah atau hal-hal yang tidak dapat diterima alasannya oleh <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama,</strong> maka dianggap mangkir (tidak masuk kerja)</li>\n<li>Selama mangkir tersebut pada ayat (1), upah tidak dibayar berdasarkan pasal 93 ayat (1) Undang-undang No. 13 tahun 2003 tentang ketenagakerjan.</li>\n<li>Dalam Hal <strong>Pihak Kedua</strong> tidak masuk kerja selama 5 (lima) hari kerja berturut-turut tanpa alasan yang sah dan telah dipanggil 2 (dua) kali secara tertulis ke alamat yang tercatat dalam data pegawai <strong>Pihak Pertama,</strong> maka <strong>Pihak Kedua</strong> dikualifikasikan mengundurkan diri berdasarkan pasal 168 UU No 13 tahun 2003 tentang Ketenagakerjaan.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 12</strong></p><p style=\"text-align:center\"><strong>CUTI</strong></p>\n<p><strong>Pihak Kedua</strong> diperkenankan menjalankan cuti yang pelaksanaannya disepakati dan diatur bersama dengan <strong>Pihak Pertama</strong> dan ditetapkan pada aturan terpisah dari Perjanjian Kerja ini.</p>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 13</strong></p><p style=\"text-align:center\"><strong>SAKIT DAN BANTUAN KESEHATAN</strong></p>\n<ol type=\"1\">\n<li>Apabila <strong>Pihak Kedua</strong> tidak masuk kerja karena sakit, maka harus segera memberitahukan pada hari itu juga kepada <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>.</li>\n<li>Apabila tidak masuk kerja karena sakit hanya 1 (satu) hari, maka dapat memberitahukannya melalui surat sakit. Jika tidak masuk kerja karena sakit melebihi 1 (satu) hari harus melampirkan Surat Keterangan Dokter pada hari pertama masuk kerja kembali. Apabila tidak melampirkan surat sakit/ Surat Keterangan Dokter, maka dianggap mangkir.</li>\n<li><strong>Pihak Kedua</strong> wajib menjaga kesehatan dirinya sendiri, jika sakit maka <strong>Pihak Pertama</strong> menyediakan fasilitas kesehatan melalui kepesertaan BPJS Kesehatan, atau fasilitas kesehatan lain sesuai ketentuan yang berlaku.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 14</strong></p><p style=\"text-align:center\"><strong>BERAKHIRNYA PERJANJIAN KERJA</strong></p>\n<ol type=\"1\">\n<li>Perjanjian Kerja ini akan berakhir demi hukum sesuai dengan Jangka Waktu Perjanjian Kerja sebagaimana disepakati dalam Pasal 1 Perjanjian Kerja ini.</li>\n<li>Perjanjian Kerja ini berakhir ketika Pihak Kedua sudah mencapai usia <strong>50 tahun</strong>.</li>\n<li>Dalam hal terjadi peristiwa pelanggaran yang dilakukan oleh <strong>Pihak Kedua</strong> terhadap ketentuan dalam Perjanjian Kerja ini, maka <strong>Pihak Pertama</strong> berdasarkan keputusannya sendiri berhak untuk mengakhiri Perjanjian Kerja ini dengan seketika tanpa kewajiban membayar ganti rugi kepada <strong>Pihak Kedua</strong>.</li>\n<li>Dalam hal <strong>Pihak Kedua</strong> dikembalikan oleh <strong>Mitra Kerja Pihak Pertama</strong> karena dianggap tidak mampu bekerja dengan baik dan/atau dinilai kurang baik meski <strong>Pihak Kedua</strong> telah diberi kesempatan untuk memperbaiki kinerjanya sebanyak 3 (tiga) kali, maka Perjanjian Kerja ini dapat diakhiri oleh <strong>Pihak Pertama</strong> tanpa kewajiban membayar ganti rugi kepada <strong>Pihak Kedua</strong>.</li>\n<li>Selama Perjanjian Kerja ini berlangsung <strong>Pihak Kedua</strong> dapat mengajukan permohonan pengunduran diri kepada <strong>Pihak Pertama</strong> selambat-lambatnya 30 (tigapuluh) hari sebelumnya dengan kewajiban membayar ganti rugi sebesar upah selama sisa masa Perjanjian Kerja.</li>\n<li>Apabila <strong>Pihak Kedua</strong> diterima atau diangkat sebagai karyawan oleh <strong>Mitra Kerja Pihak Pertama</strong> sebelum habis Perjanjian Kerja, maka <strong>Pihak Kedua</strong> diwajibkan untuk membayar ganti rugi sisa waktu Perjanjian Kerja.</li>\n<li>Apabila <strong>Pihak Kedua</strong> diterima atau diangkat sebagai karyawan oleh <strong>Mitra Kerja Pihak Pertama</strong> setelah habis masa Perjanjian Kerja, maka <strong>Pihak Pertama</strong> membebaskan <strong>Pihak Kedua</strong> untuk membayar ganti rugi dalam bentuk apapun juga.</li>\n<li>Dengan berakhirnya Perjanjian Kerja maka segala hak dan kewajiban akan berakhir pada tanggal dan hari berakhirnya Perjanjian Kerja tersebut.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 15</strong></p><p style=\"text-align:center\"><strong>PERPANJANGAN PERJANJIAN KERJA</strong></p>\n<ol type=\"1\">\n<li>Bilamana <strong>Pihak Pertama</strong> akan memperpanjang Perjanjian Kerja yang disetujui oleh <strong>Pihak Kedua</strong>, maka <strong>Pihak Pertama</strong> akan memberitahukan kepada <strong>Pihak Kedua</strong> paling lambat 7 (tujuh) hari sebelum Perjanjian Kerja ini berakhir dan dengan kesepakatan dari <strong>Para Piha</strong>k dibuatkan perpanjangan Perjanjian Kerja (addendum/amandemen)</li>\n<li>Dalam hal terjadi peristiwa pelanggaran yang dilakukan oleh <strong>Pihak Kedua</strong> terhadap ketentuan dalam Perjanjian Kerja ini, maka <strong>Pihak Pertama</strong> berdasarkan keputusannya sendiri berhak untuk mengakhiri Perjanjian Kerja ini dengan seketika tanpa kewajiban membayar ganti rugi kepada <strong>Pihak Kedua</strong></li>\n<li>Dalam hal Perjanjian Kerja ini tidak diperpanjang maka sesuai kesepakatan antara <strong>Pihak Pertama</strong> dan <strong>Pihak Kedua</strong>, maka Perjanjian Kerja ini akan berakhir demi hukum pada tanggal yang telah disepakati, sehingga hubungan kerja <strong>Para Pihak</strong> berakhir dengan sendirinya.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 16</strong></p><p style=\"text-align:center\"><strong>KEADAAN MEMAKSA</strong></p>\n<ol type=\"1\">\n<li>Keadaan Memaksa adalah peristiwa-peristiwa yang secara langsung mempengaruhi pelaksanaan Perjanjian, dan terjadi di luar kekuasaan dan kemampuan Para Pihak untuk mengatasinya yaitu:\n<ol type=\"a\">\n<li>Bencana alam;</li>\n<li>Bencana non alam (antara lain epidemi dan wabah penyakit);</li>\n<li>Huru-hara;</li>\n<li>Pemberontakan;</li>\n<li>Perang;</li>\n<li>Pemogokan;</li>\n<li>Kebakaran;</li>\n<li>Gangguan industri lainnya sebagaimana dinyatakan melalui keputusan bersama antara menteri-menteri teknis terkait;</li>\n<li>Peraturan Pemerintah mengenai keadaan bahaya, sehingga Pihak Kedua terpaksa tidak dapat memenuhi kewajibannya atau menghentikan pekerjaannya; dan/atau</li>\n<li>Peraturan Pemerintah mengenai ketenagakerjaan yang berlaku secara serta merta.</li>\n</ol></li>\n<li>Peristiwa-peristiwa dimaksud harus dibenarkan oleh Penguasa setempat, dan diberitahukan secara tertulis oleh <strong>Pihak Kedua</strong> kepada <strong>Pihak Pertama</strong> selambat-lambatnya 7 (tujuh) hari sejak terjadinya peristiwa dimaksud untuk disetujui oleh <strong>Pihak Pertama</strong>.</li>\n<li>Pada saat terjadinya Keadaan Memaksa, Perjanjian ini akan dihentikan sementara hingga Keadaan Memaksa berakhir dengan ketentuan, <strong>Pihak Kedua</strong> berhak untuk menerima pembayaran sesuai pelaksanaan pekerjaan yang telah dilakukan.</li>\n<li>Dalam hal selama masa Keadaan Memaksa, <strong>Pihak Pertama</strong> memerintahkan secara tertulis kepada <strong>Pihak Kedua</strong> untuk sedapat mungkin meneruskan pekerjaan, maka <strong>Pihak Kedua</strong> berhak menerima pembayaran sebagaimana ditentukan dalam Perjanjian Kerja dan mendapat penggantian biaya yang wajar sesuai dengan yang telah dikeluarkan untuk bekerja dalam situasi demikian.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 17</strong></p><p style=\"text-align:center\"><strong>PENYELESAIAN PERSELISIHAN</strong></p>\n<ol type=\"1\">\n<li>Perjanjian ini tunduk pada hukum Negara Republik Indonesia.</li>\n<li>Apabila terjadi perselisihan antara <strong>Para Pihak</strong> sehubungan dengan Perjanjian ini, maka perselisihan tersebut akan diselesaikan secara musyawarah untuk mufakat oleh <strong>Para Pihak</strong>. Namun, apabila perselisihan tersebut tidak dapat diselesaikan secara musyawarah dalam jangka waktu 60 (enam puluh) hari, maka <strong>Para Pihak</strong> sepakat untuk menyelesaikan perselisihan yang terjadi melalui Dinas Tenaga Kerja tempat <strong>Pihak Kedua bekerja.</strong></li>\n<li>Selama perselisihan masih dalam proses penyelesaian, <strong>Para Pihak</strong> tetap berkewajiban untuk menyelesaikan kewajibannya masing-masing sebagaimana ditentukan dalam Perjanjian ini.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 18</strong></p><p style=\"text-align:center\"><strong>KELANGSUNGAN USAHA</strong></p>\n<ol type=\"1\">\n<li>Apabila <strong>Mitra Kerja Pihak Pertama</strong> mengakhiri kerjasama dengan <strong>Pihak Pertama</strong> dan menunjuk vendor lain, maka Perjanjian ini akan berakhir dengan sendirinya.</li>\n<li><strong>Pihak Kedua</strong> tidak diperkenankan menuntut <strong>Pihak Pertama</strong> apabila Perjanjian berakhir dikarenakan ketentuan yang berlaku dalam Pasal 18 ayat 1 diatas.</li>\n</ol>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 19</strong></p><p style=\"text-align:center\"><strong>KEBERSIHAN DAN KERAPIHAN</strong></p>\n<p><strong>Pihak Kedua</strong> menjaga dan memelihara kebersihan dan kerapihan tempat kerja dan mematuhi Tata Tertib dan Aturan Kedisiplinan Perusahaan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong>.</p>\n<p style=\"text-align:center;margin-top:10pt;margin-bottom:0\"><strong>Pasal 20</strong></p><p style=\"text-align:center\"><strong>PENUTUP</strong></p>\n<ol type=\"1\">\n<li><strong>Pihak Pertama</strong> akan memberikan Surat Peringatan (SP I / II / III) dengan terlebih dahulu melihat jenis dan tingkat pelanggaran terhadap <strong>Pihak Kedua</strong> yang melakukan pelanggaran dan/atau kesalahan sebelum menjatuhkan sanksi Pengakhiran Hubungan Kerja dengan mengindahkan peraturan perundang-undangan yang berlaku.</li>\n<li><strong>Pihak Pertama</strong> dapat memberikan sanksi Pengakhiran Hubungan Kerja kepada <strong>Pihak Kedua</strong> tanpa peringatan terlebih dahulu apabila terbukti <strong>Pihak Kedua</strong> telah melakukan kesalahan berat dan/atau membahayakan perusahaan <strong>Pihak Pertama</strong> dan/atau <strong>Mitra Kerja Pihak Pertama</strong> sebagaimana dimaksud dalam Undang-undang dan peraturan Ketenagakerjaan yang berlaku.</li>\n<li>Hal-hal teknis yang belum diatur dalam Perjanjian Kerja ini akan ditetapkan lebih lanjut dalam keputusan tersendiri oleh <strong>Pihak Pertama</strong>.</li>\n<li>Perjanjian Kerja ini dibuat dengan itikad baik, bebas dari tekanan ataupun paksaan dari pihak manapun serta ditandatangani dalam keadaan sadar oleh kedua belah pihak di atas materai secukupnya asli rangkap 2 (dua) yang masing-masing memiliki kekuatan hukum yang sama.</li>\n</ol>\n<p style=\"text-align:right;margin-top:12pt\">{{tempat_surat}}, {{tanggal_surat}}</p>\n<table style=\"width:100%\"><tbody><tr><td style=\"width:50%;text-align:center\"><strong>Pihak Kedua</strong><br><br><br><br><br><strong>{{nama_karyawan}}</strong></td><td style=\"width:50%;text-align:center\"><strong>Pihak Pertama</strong><br><br><br><br><br><strong>{{nama_pihak_pertama}}</strong></td></tr></tbody></table>"
};

kontrak._bind();
window.addEventListener('resize', () => kontrak._fitPapers());
window.kontrak = kontrak;
window.initKontrak = () => kontrak.init();

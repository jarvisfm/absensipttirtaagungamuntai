/**
 * Portal Karyawan - Menu LEMBUR & Surat Perintah Lembur (SPL)
 * Backend: Lembur.gs  |  Konsep: "SOP dan Template SPL Menu Lembur" + simulasi UI.
 *
 * Satu halaman, tab tampil menurut peran:
 *   Tugas Saya      - semua karyawan: Terima/Tolak, foto kegiatan (pengganti absen; saat atau setelah lembur), riwayat
 *   Buat SPL        - Asmen / Jafung / Manajer: terbitkan SPL untuk karyawan timnya
 *   SPL Tim Saya    - pemberi perintah: pantau, verifikasi (Setujui / Revisi), batalkan, cetak
 *   Persetujuan     - Manajer / Direktur: putuskan SPL yang melebihi kuota
 *   Divisi          - Manajer: lihat semua SPL bagiannya (hanya lihat)
 *   Rekap           - Admin / HR / Direktur: semua divisi + upah + export Excel
 */
const lembur = {
    ctx: null,
    tab: '',
    data: {},          // tab -> daftar SPL dari server
    err: '',
    loading: false,
    bulan: '',         // "YYYY-MM" untuk tab tim/divisi/rekap
    offset: 0,         // selisih jam server - jam perangkat (ms)
    cand: [],
    candInfo: '',
    form: null,
    _timer: null,
    _seq: 0,
    _xlsx: null,

    // ── bantuan kecil ───────────────────────────────────────
    _e(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    _$(id) { return document.getElementById(id); },
    _now() { return Date.now() + this.offset; },
    _hm(iso) {
        if (!iso) return '-';
        const d = new Date(iso);
        if (isNaN(d)) return '-';
        return d.toLocaleTimeString('id-ID', { timeZone: 'Asia/Makassar', hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':');
    },
    _dur(m) {
        m = Math.max(0, Math.round(Number(m) || 0));
        return Math.floor(m / 60) + ' Jam ' + (m % 60) + ' Menit';
    },
    _rp(n) { return 'Rp ' + (Math.round(Number(n) || 0)).toLocaleString('id-ID'); },
    _tgl(t, panjang) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(t || ''));
        if (!m) return String(t || '-');
        const hari = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const bln = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
        return hari[d.getUTCDay()] + ', ' + (+m[3]) + ' ' + (panjang ? bln[+m[2] - 1] : bln[+m[2] - 1].slice(0, 3)) + ' ' + m[1];
    },
    _todayStr() {
        return new Date(this._now() + 8 * 3600000).toISOString().slice(0, 10);
    },
    _mulaiMs(tgl, hm) { return new Date(tgl + 'T' + hm + ':00+08:00').getTime(); },
    _toast(t, m) { if (typeof toast !== 'undefined' && toast[t]) toast[t](m); },

    DET: {
        menunggu_konfirmasi: ['Menunggu Konfirmasi', 'wait'], diterima: ['Diterima', 'acc'], ditolak: ['Ditolak Karyawan', 'bad'],
        berjalan: ['Sedang Lembur', 'run'], selesai: ['Menunggu Verifikasi', 'wait'], revisi: ['Perlu Revisi', 'bad'],
        terverifikasi: ['Terverifikasi (Siap Bayar)', 'done'], dibatalkan: ['Dibatalkan', 'off']
    },
    HDR: { 'Menunggu Approval': 'wait', Terbit: 'acc', Ditolak: 'bad', Dibatalkan: 'off' },
    _stDet(d) {
        if (d.terlewat) return '<span class="lbr-st off"><i class="fas fa-clock"></i> Terlewat</span>';
        const x = this.DET[d.status] || [d.status, 'off'];
        return `<span class="lbr-st ${x[1]}">${this._e(x[0])}</span>`;
    },
    _jenisBadge(s) { return s && s.jenis === 'otomatis' ? ' <span class="lbr-st acc" style="font-size:.62rem;" title="Tanpa absen: jam & upah ditetapkan pembuat SPL"><i class="fas fa-bolt"></i> SPL Otomatis</span>' : ''; },
    _stHdr(s) { return `<span class="lbr-st ${this.HDR[s] || 'off'}">${this._e(s)}</span>`; },

    // ── siklus ──────────────────────────────────────────────
    async init() {
        const root = this._$('lembur-root');
        if (!root) return;
        if (!this.bulan) this.bulan = new Date().toISOString().slice(0, 7);
        if (!this.ctx) {
            root.innerHTML = this._hero() + '<div class="lbr-empty"><i class="fas fa-spinner fa-spin"></i><p>Memuat menu Lembur...</p></div>';
            await this.loadCtx();
        } else {
            this.loadCtx(true);
        }
        this._tabsValid();
        await this.loadTab(false);
        this._startTimer();
    },

    async loadCtx(silent) {
        try {
            const r = await api.request('getSplContext', { ...api._pbAuth() });
            if (!r || !r.success) throw new Error((r && r.error) || 'Gagal memuat');
            this.ctx = r.data;
            this.offset = r.data.serverMs - Date.now();
            this.err = '';
        } catch (e) {
            if (!silent) { this.err = e.message || 'Gagal memuat menu Lembur'; this.render(); }
        }
    },

    _tabList() {
        const c = this.ctx;
        if (!c) return [];
        const t = [];
        if (c.adaEmp) t.push(['saya', 'Tugas Saya', 'fa-clipboard-check']);
        if (c.bolehBuat) { t.push(['buat', 'Buat SPL', 'fa-file-circle-plus']); t.push(['tim', 'SPL Tim Saya', 'fa-people-group']); }
        if (c.bolehSetuju) t.push(['persetujuan', 'Persetujuan', 'fa-stamp']);
        if (c.bolehDivisi) t.push(['divisi', 'Divisi', 'fa-sitemap']);
        if (c.bolehRekap) t.push(['rekap', 'Rekap', 'fa-table-list']);
        return t;
    },
    _tabsValid() {
        const t = this._tabList();
        if (!t.length) { this.tab = ''; return; }
        if (!t.some(x => x[0] === this.tab)) this.tab = t[0][0];
    },

    setTab(t) {
        this.tab = t;
        this.render();
        this.loadTab(false);
    },

    async loadTab(silent, force) {
        if (!this.ctx) return;
        const tab = this.tab;
        if (!tab) { this.render(); return; }
        if (tab === 'buat') {
            this._initForm();
            this.render();
            if (!this.cand.length) this.loadCand();
            return;
        }
        const seq = ++this._seq;
        if (!silent) { this.loading = true; this.err = ''; this.render(); }
        try {
            const r = await api.request('getSplList', { scope: tab, bulan: ['tim', 'divisi', 'rekap'].indexOf(tab) !== -1 ? this.bulan : '', ...api._pbAuth() });
            if (seq !== this._seq) return;
            if (!r || !r.success) throw new Error((r && r.error) || 'Gagal memuat data lembur');
            this.data[tab] = r.data || [];
            if (r.serverMs) this.offset = r.serverMs - Date.now();
            this.err = '';
        } catch (e) {
            if (seq !== this._seq) return;
            if (!silent || !this.data[tab]) this.err = e.message || 'Gagal memuat data lembur';
        }
        this.loading = false;
        if (silent && !force && this._hasDraft()) return;
        this.render();
    },

    _startTimer() {
        if (this._timer) return;
        this._timer = setInterval(() => {
            const root = this._$('lembur-root');
            if (!root || root.offsetParent === null || document.hidden || !this.ctx) return;
            if (this.tab && this.tab !== 'buat') this.loadTab(true);
        }, 60000);
    },

    // Jangan menimpa ketikan karyawan (laporan / alasan) saat penyegaran otomatis.
    _hasDraft() {
        const el = document.activeElement;
        if (el && /^(TEXTAREA|INPUT)$/.test(el.tagName) && el.closest && el.closest('#lembur-root')) return true;
        let draft = false;
        document.querySelectorAll('#lembur-root textarea').forEach(t => { if (t.value) draft = true; });
        document.querySelectorAll('#lembur-root [data-up]').forEach(b => { if (window.berkasUpload && berkasUpload.get(b.id)) draft = true; });
        return draft;
    },

    // ── kerangka halaman ────────────────────────────────────
    _hero() {
        const c = this.ctx;
        let peran = 'Karyawan';
        if (c) {
            if (c.bolehRekap && !c.adaEmp) peran = 'Admin / HR';
            else if (c.bolehDivisi) peran = 'Manajer';
            else if (c.bolehBuat) peran = 'Asmen / Jafung';
        }
        return `<div class="lbr-hero"><div class="lbr-hero-ic"><i class="fas fa-business-time"></i></div>
            <div class="lbr-hero-tx"><h2>Lembur &amp; Surat Perintah Lembur (SPL)</h2>
            <p>Penugasan lembur yang sah, terukur outputnya, dan tercatat lewat selfie + GPS.</p></div>
            <span class="lbr-role"><i class="fas fa-user-shield"></i> ${this._e(peran)}</span></div>`;
    },

    _flow() {
        const on = { buat: 1, persetujuan: 1, saya: 3, tim: 4 }[this.tab] || 0;
        const s = [['Fase 1 • Asmen/Jafung', 'Pengajuan SPL', 'Pilih tim, jadwal, dan target output.'],
            ['Fase 2 • Karyawan', 'Konfirmasi Tugas', 'Terima atau tolak perintah lembur.'],
            ['Fase 3 • Karyawan', 'Foto Kegiatan', 'Langsung lembur tanpa absen, kirim foto kegiatan (saat / setelah lembur).'],
            ['Fase 4 • Asmen & HR', 'Verifikasi & Payroll', 'Validasi durasi efektif & hitung upah.']];
        return `<div class="lbr-flow">${s.map((x, i) => `<div class="lbr-step${on === i + 1 ? ' on' : ''}"><small>${x[0]}</small><b>${x[1]}</b><span>${x[2]}</span></div>`).join('')}</div>`;
    },

    render() {
        const root = this._$('lembur-root');
        if (!root) return;
        if (!this.ctx) {
            root.innerHTML = this._hero() + (this.err
                ? `<div class="lbr-empty"><i class="fas fa-triangle-exclamation"></i><p>${this._e(this.err)}</p><button class="lbr-btn" onclick="lembur.init()"><i class="fas fa-rotate"></i> Coba lagi</button></div>`
                : '<div class="lbr-empty"><i class="fas fa-spinner fa-spin"></i><p>Memuat menu Lembur...</p></div>');
            return;
        }
        const tabs = this._tabList();
        if (!tabs.length) {
            root.innerHTML = this._hero() + '<div class="lbr-empty"><i class="fas fa-user-slash"></i><p>Akun Anda belum terhubung ke data karyawan. Aktifkan Mode Karyawan atau hubungi Admin.</p></div>';
            return;
        }
        const nTim = (this.data.tim || []).reduce((n, s) => n + s.details.filter(d => d.canVerify).length, 0);
        const nSaya = (this.data.saya || []).reduce((n, s) => n + s.details.filter(d => this._perluAksi(d, s)).length, 0);
        const badge = { persetujuan: this.ctx.menungguApproval, tim: nTim, saya: nSaya };
        root.innerHTML = this._hero() + this._flow() + `<div class="lbr-tabs">${tabs.map(t =>
            `<button class="lbr-tab${t[0] === this.tab ? ' on' : ''}" onclick="lembur.setTab('${t[0]}')"><i class="fas ${t[2]}"></i> ${t[1]}${badge[t[0]] ? `<span class="lbr-badge">${badge[t[0]]}</span>` : ''}</button>`).join('')}</div>
            <div id="lbr-panel">${this._panel()}</div>`;
        this._afterRender();
    },

    _panel() {
        if (this.err && !this.data[this.tab] && this.tab !== 'buat') {
            return `<div class="lbr-empty"><i class="fas fa-triangle-exclamation"></i><p>${this._e(this.err)}</p><button class="lbr-btn" onclick="lembur.loadTab(false)"><i class="fas fa-rotate"></i> Coba lagi</button></div>`;
        }
        if (this.loading && !this.data[this.tab] && this.tab !== 'buat') {
            return '<div class="lbr-empty"><i class="fas fa-spinner fa-spin"></i><p>Memuat data...</p></div>';
        }
        switch (this.tab) {
            case 'saya': return this._panelSaya();
            case 'buat': return this._panelBuat();
            case 'tim': return this._panelTim();
            case 'persetujuan': return this._panelPersetujuan();
            case 'divisi': return this._panelTabel('divisi');
            case 'rekap': return this._panelTabel('rekap');
        }
        return '';
    },

    _afterRender() {
        if (this.tab === 'saya') {
            (this.data.saya || []).forEach(s => s.details.forEach(d => {
                if (d.canClockOut || d.canResubmit || d.canFotoKegiatan) berkasUpload.mount('lbr-up-' + d.id);
            }));
            this._jadwalkanBuka();
        }
        if (this.tab === 'buat') { this._paintCand(); this._paintSummary(); }
    },

    _barBulan(extra) {
        return `<div class="lbr-card lbr-bar"><div class="lbr-f"><label>Bulan</label>
            <input type="month" value="${this._e(this.bulan)}" onchange="lembur.setBulan(this.value)"></div>${extra || ''}</div>`;
    },
    setBulan(v) { if (v) { this.bulan = v; this.loadTab(false); } },

    // ── TAB: Tugas Saya ─────────────────────────────────────
    _perluAksi(d, s) {
        if (s.status !== 'Terbit') return false;
        return d.canRespond || d.canFotoKegiatan || d.status === 'revisi' || d.status === 'berjalan';
    },
    _bisaClockIn(d, s) { return false; }, // (22 Des 2026) Clock-In dihapus, diganti foto kegiatan

    _panelSaya() {
        const list = this.data.saya || [];
        if (!list.length) return '<div class="lbr-empty"><i class="fas fa-mug-hot"></i><p>Belum ada penugasan lembur untuk Anda.</p></div>';
        const mine = [];
        list.forEach(s => s.details.forEach(d => mine.push({ s, d })));
        const aksi = mine.filter(x => this._perluAksi(x.d, x.s) || (x.s.status === 'Terbit' && x.d.status === 'diterima'));
        const lain = mine.filter(x => aksi.indexOf(x) === -1);
        let h = '';
        if (aksi.length) h += `<div class="lbr-sec">Perlu tindakan / berjalan</div><div class="lbr-list">${aksi.map(x => this._kartuSaya(x.s, x.d)).join('')}</div>`;
        if (lain.length) h += `<div class="lbr-sec">Riwayat Lembur</div><div class="lbr-list">${lain.map(x => this._kartuSaya(x.s, x.d)).join('')}</div>`;
        return h;
    },

    _infoDasar(s) {
        return `<div class="lbr-meta"><span><i class="fas fa-user-tie"></i>Pemberi tugas: <b>${this._e(s.pemberiNama)}</b></span>
            <span><i class="fas fa-calendar-day"></i>${this._e(s.kategori)}</span>
            <span><i class="fas fa-location-dot"></i>${this._e(s.lokasi)}</span></div>`;
    },

    _kartuSaya(s, d) {
        const cls = d.status === 'berjalan' ? 'run' : (this._perluAksi(d, s) ? 'act' : (d.status === 'ditolak' || d.status === 'revisi' ? 'bad' : ''));
        let isi = '';
        if (s.status === 'Dibatalkan') {
            isi = '<div class="lbr-box">SPL ini dibatalkan oleh pemberi perintah.</div>';
        } else if (d.canRespond) {
            isi = (s.jenis === 'otomatis' ? `<div class="lbr-box"><i class="fas fa-bolt"></i> <b>SPL Otomatis:</b> tanpa absen. Jika Anda terima, Anda boleh langsung lembur. Setelah <b>foto kegiatan</b> dikirim (saat atau setelah lembur), lembur tercatat <b>${this._e(s.jamMulai)} - ${this._e(s.jamSelesai)} WITA (${this._dur(s.durasiMenit)})</b> dan masuk perhitungan upah.</div>` : `<div class="lbr-box"><i class="fas fa-camera"></i> Tanpa absen: setelah menerima Anda boleh langsung lembur. <b>Foto kegiatan wajib</b> dikirim saat atau setelah lembur.</div>`) + `<div class="lbr-lbl" style="margin:8px 0 6px;">Konfirmasi kesediaan lembur</div>
                <div class="lbr-acts two"><button class="lbr-btn ok" onclick="lembur.terima('${d.id}')"><i class="fas fa-check"></i> Terima Tugas</button>
                <button class="lbr-btn" onclick="lembur.tolak('${d.id}')"><i class="fas fa-xmark"></i> Tolak</button></div>`;
        } else if (d.canFotoKegiatan && d.status === 'diterima') {
            isi = this._formFotoKegiatan(s, d, 'Anda sudah menerima tugas ini. <b>Silakan langsung lembur tanpa absen</b> - foto kegiatan wajib dikirim, boleh saat lembur maupun setelah lembur selesai.');
        } else if (d.status === 'berjalan') {
            isi = `<div class="lbr-box ok"><i class="fas fa-stopwatch"></i> Sedang lembur sejak <b>${this._hm(d.clockInAt)} WITA</b></div>
                <div class="lbr-f" style="margin-top:8px;"><label>Laporan hasil pekerjaan (wajib)</label>
                <textarea id="lbr-lap-${d.id}" placeholder="Tuliskan hasil kerja yang telah diselesaikan..."></textarea></div>
                <div class="lbr-f"><label>Lampiran bukti foto / dokumen (wajib)</label><div id="lbr-up-${d.id}" data-up="1"></div></div>
                <div class="lbr-acts"><button class="lbr-btn bad block" onclick="lembur.clockOut('${d.id}')"><i class="fas fa-flag-checkered"></i> Selesai &amp; Clock-Out Lembur</button></div>`;
        } else if (d.status === 'selesai') {
            isi = d.clockInAt
                ? `<div class="lbr-box">Lembur selesai: <b>${this._hm(d.clockInAt)} - ${this._hm(d.clockOutAt)}</b> WITA (efektif ${this._dur(d.durasiEfektifMenit)}). Menunggu verifikasi ${this._e(s.pemberiNama)}.</div>`
                : `<div class="lbr-box"><i class="fas fa-camera"></i> Foto kegiatan terkirim${d.fotoKegiatanSaat ? ' (' + this._e(d.fotoKegiatanSaat) + ' lembur)' : ''}${d.fotoKegiatanUrl ? ` - <a href="${this._e(d.fotoKegiatanUrl)}" target="_blank" rel="noopener">lihat foto</a>` : ''}. Menunggu verifikasi ${this._e(s.pemberiNama)}.</div>`;
        } else if (d.status === 'revisi' && d.canFotoKegiatan && !d.clockInAt) {
            isi = `<div class="lbr-box bad"><b>Catatan revisi:</b> ${this._e(d.catatanVerifikasi)}</div>` + this._formFotoKegiatan(s, d, 'Kirim ulang foto kegiatan yang sesuai catatan revisi.');
        } else if (d.status === 'revisi') {
            isi = `<div class="lbr-box bad"><b>Catatan revisi:</b> ${this._e(d.catatanVerifikasi)}</div>
                <div class="lbr-f" style="margin-top:8px;"><label>Perbaiki laporan hasil pekerjaan</label><textarea id="lbr-lap-${d.id}">${this._e(d.laporan)}</textarea></div>
                <div class="lbr-f"><label>Lampiran baru (opsional)</label><div id="lbr-up-${d.id}" data-up="1"></div></div>
                <div class="lbr-acts"><button class="lbr-btn pri block" onclick="lembur.resubmit('${d.id}')"><i class="fas fa-paper-plane"></i> Kirim Perbaikan</button></div>`;
        } else if (d.status === 'terverifikasi') {
            isi = `<div class="lbr-box ok"><i class="fas fa-circle-check"></i> ${d.fotoKegiatanUrl ? `Foto kegiatan terkirim${d.fotoKegiatanSaat ? ' (' + this._e(d.fotoKegiatanSaat) + ' lembur)' : ''}. ` : ''}Terverifikasi oleh ${this._e(d.verifiedBy)}. Durasi efektif masuk gaji: <b>${this._dur(d.durasiEfektifMenit)}</b>${d.nominalUpah !== undefined && d.nominalUpah > 0 ? ` &bull; estimasi upah lembur <b>${this._rp(d.nominalUpah)}</b>` : ''}.</div>`;
        } else if (d.status === 'ditolak') {
            isi = `<div class="lbr-box bad"><b>Anda menolak tugas ini.</b> Alasan: ${this._e(d.alasanTolak)}</div>`;
        } else if (d.terlewat) {
            isi = '<div class="lbr-box">Waktu lembur ini sudah lewat tanpa dilaksanakan.</div>';
        }
        return `<div class="lbr-card lbr-spl ${cls}">
            <div class="lbr-spl-top"><div><div class="lbr-no">${this._e(s.nomorSurat)}</div>
            <div class="lbr-when">${this._e(this._tgl(s.tanggal))} &bull; ${this._e(s.jamMulai)} - ${this._e(s.jamSelesai)}${this._jenisBadge(s)}</div></div>${this._stDet(d)}</div>
            ${this._infoDasar(s)}
            <div class="lbr-box"><b>Target output:</b> ${this._e(d.uraian)}</div>
            ${isi}
            <div class="lbr-acts"><button class="lbr-btn sm" onclick="lembur.cetak('${s.id}')"><i class="fas fa-print"></i> Lihat / Cetak SPL</button></div>
        </div>`;
    },

    // ── Foto kegiatan (pengganti absen lembur) ───────────────
    _formFotoKegiatan(s, d, info) {
        return `<div class="lbr-box ok"><i class="fas fa-person-digging"></i> ${info}</div>
            <div class="lbr-f" style="margin-top:8px;"><label>Foto kegiatan lembur (wajib)</label><div id="lbr-up-${d.id}" data-up="1"></div></div>
            <div class="lbr-f"><label>Keterangan kegiatan (opsional)</label><textarea id="lbr-ket-${d.id}" placeholder="Contoh: perbaikan pipa distribusi di Jl. ..."></textarea></div>
            <div class="lbr-acts"><button class="lbr-btn pri block" onclick="lembur.kirimFotoKegiatan('${d.id}')"><i class="fas fa-camera"></i> Kirim Foto Kegiatan</button></div>`;
    },
    async kirimFotoKegiatan(id) {
        if (berkasUpload.isBusy('lbr-up-' + id)) { this._toast('error', 'Foto masih diproses, tunggu sebentar.'); return; }
        const foto = berkasUpload.get('lbr-up-' + id);
        if (!foto) { this._toast('error', 'Unggah foto kegiatan dulu.'); return; }
        if (String(foto.mime || '').indexOf('image/') !== 0) { this._toast('error', 'Bukti kegiatan harus berupa foto (JPG/PNG), bukan PDF.'); return; }
        const ket = ((this._$('lbr-ket-' + id) || {}).value || '').trim();
        const ok = await this._kirim('kirimFotoKegiatanSpl', { detailId: id, fotoBase64: foto.base64, fotoMime: foto.mime, keterangan: ket }, 'Foto kegiatan terkirim. Terima kasih!');
        if (ok) this.loadTab(true, true);
    },

    // ── jendela waktu Clock-In ──────────────────────────────
    _kapanBuka(d, s) {
        const hari = s.tanggal === this._todayStr() ? 'hari ini' : this._tgl(s.tanggal);
        return hari + ' pukul ' + this._hm(new Date(d.clockInBukaMs).toISOString()) + ' WITA';
    },
    // Tombol yang belum aktif tetap memberi jawaban saat ditekan.
    cobaClockIn(id) {
        let x = null;
        (this.data.saya || []).forEach(s => s.details.forEach(d => { if (String(d.id) === String(id)) x = { s, d }; }));
        if (!x) return;
        if (this._bisaClockIn(x.d, x.s)) { this.render(); this.clockIn(id); return; }
        this._toast('error', 'Belum bisa Clock-In. Baru dibuka ' + this._kapanBuka(x.d, x.s) + '.');
    },
    // Tampilkan tombol aktif tepat saat jendela terbuka, tanpa menunggu penyegaran 60 detik.
    _jadwalkanBuka() {
        clearTimeout(this._timerBuka);
        const n = this._now();
        const nanti = [];
        (this.data.saya || []).forEach(s => s.details.forEach(d => {
            if (s.status === 'Terbit' && d.status === 'diterima' && d.clockInBukaMs > n) nanti.push(d.clockInBukaMs - n);
        }));
        if (!nanti.length) return;
        this._timerBuka = setTimeout(() => {
            if (this.tab === 'saya' && !this._hasDraft()) this.render();
        }, Math.min(Math.min(...nanti) + 500, 2147483647));
    },

    // ── aksi karyawan ───────────────────────────────────────
    async terima(id) {
        const ok = await this._kirim('respondSpl', { detailId: id, aksi: 'terima' }, 'Tugas lembur diterima.');
        if (ok) this.loadTab(true, true);
    },
    async tolak(id) {
        const alasan = await this._prompt({ judul: 'Tolak Tugas Lembur', info: 'Sebutkan alasan yang valid (mis. sakit atau urusan keluarga mendesak). Pemberi tugas akan diberi tahu.', label: 'Alasan penolakan', tombol: 'Tolak Tugas', bad: true, min: 5 });
        if (alasan === null) return;
        const ok = await this._kirim('respondSpl', { detailId: id, aksi: 'tolak', alasan }, 'Penolakan dikirim.');
        if (ok) this.loadTab(true, true);
    },
    async clockIn(id) {
        const f = await this._ambilFoto('Selfie & Clock-In Lembur');
        if (!f) return;
        const ok = await this._kirim('clockInSpl', { detailId: id, foto: f.foto, lat: f.lat, lng: f.lng, akurasi: f.akurasi }, 'Clock-In lembur berhasil. Selamat bekerja!');
        if (ok) this.loadTab(true, true);
    },
    async clockOut(id) {
        const lap = (this._$('lbr-lap-' + id) || {}).value || '';
        if (lap.trim().length < 10) { this._toast('error', 'Isi ringkasan hasil pekerjaan dulu (minimal 10 karakter).'); return; }
        if (berkasUpload.isBusy('lbr-up-' + id)) { this._toast('error', 'Berkas masih diproses, tunggu sebentar.'); return; }
        const lamp = berkasUpload.get('lbr-up-' + id);
        if (!lamp) { this._toast('error', 'Unggah lampiran bukti foto/dokumen dulu.'); return; }
        const f = await this._ambilFoto('Selfie & Clock-Out Lembur');
        if (!f) return;
        const ok = await this._kirim('clockOutSpl', {
            detailId: id, laporan: lap.trim(), lampiranBase64: lamp.base64, lampiranMime: lamp.mime,
            foto: f.foto, lat: f.lat, lng: f.lng, akurasi: f.akurasi
        }, 'Lembur selesai dilaporkan. Menunggu verifikasi.');
        if (ok) this.loadTab(true, true);
    },
    async resubmit(id) {
        const lap = (this._$('lbr-lap-' + id) || {}).value || '';
        if (lap.trim().length < 10) { this._toast('error', 'Isi ringkasan hasil pekerjaan (minimal 10 karakter).'); return; }
        if (berkasUpload.isBusy('lbr-up-' + id)) { this._toast('error', 'Berkas masih diproses, tunggu sebentar.'); return; }
        const lamp = berkasUpload.get('lbr-up-' + id);
        const ok = await this._kirim('resubmitSpl', { detailId: id, laporan: lap.trim(), lampiranBase64: lamp ? lamp.base64 : '', lampiranMime: lamp ? lamp.mime : '' }, 'Perbaikan laporan dikirim.');
        if (ok) this.loadTab(true, true);
    },

    // ── TAB: Buat SPL ───────────────────────────────────────
    _initForm() {
        if (this.form) return;
        const besok = new Date(this._now() + 8 * 3600000 + 86400000).toISOString().slice(0, 10);
        this.form = { jenis: 'terencana', unit: '', nominal: {}, tanggal: besok, kategori: 'Hari Kerja Biasa', jamMulai: '17:30', jamSelesai: '20:30', lokasi: 'Kantor', alasan: '', darurat: false, beritaAcara: '', pilih: {} };
        this._autoKategori();
    },
    _autoKategori() {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(this.form.tanggal || '');
        if (!m) return;
        const dow = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
        if (dow === 0) this.form.kategori = 'Hari Libur Mingguan / Nasional';
    },

    _panelBuat() {
        this._initForm(); // form harus ada sebelum dirender (setTab memanggil render() lebih dulu daripada loadTab())
        const f = this.form;
        const opt = (arr, v) => arr.map(x => `<option value="${this._e(x[0])}"${x[0] === v ? ' selected' : ''}>${this._e(x[1])}</option>`).join('');
        const oto = f.jenis === 'otomatis';
        return `<div class="lbr-card lbr-form">
            <div class="lbr-note">💡 <b>Validasi sistem:</b> hari kerja biasa maksimal 4 jam/hari dan semua hari maksimal 18 jam/minggu (PP 35/2021) - lebih dari itu butuh persetujuan Manajer. SPL diinput minimal 2 jam sebelum mulai. Karyawan yang sedang Cuti/Sakit/Izin otomatis tidak muncul.</div>
            <div class="lbr-f"><label>Jenis SPL</label><select id="lbr-f-jenis" onchange="lembur.setJenis(this.value)">${opt([['terencana', 'SPL Terencana (tanpa absen, pelaksana kirim foto kegiatan)'], ['otomatis', 'SPL Otomatis (tanpa absen, jam & upah ditetapkan pembuat SPL)']], f.jenis)}</select></div>
            <div class="lbr-box" id="lbr-jenis-info" style="display:${f.jenis === 'otomatis' ? 'block' : 'none'};margin-bottom:10px;"><i class="fas fa-bolt"></i> <b>SPL Otomatis:</b> untuk <b>TRD dan Operator yang terjadwal jaga</b> (bukan hari libur / tanggal merah - itu pakai SPL Terencana). Pelaksana dan jam lembur diambil otomatis dari jadwal jaga: jam jaga di atas 8 jam kerja dihitung lembur. Karyawan hanya perlu Terima / Tolak lalu mengirim foto kegiatan (saat atau setelah lembur), tanpa Selfie / Clock-In / Clock-Out. Upahnya otomatis dihitung (boleh diisi manual per karyawan).</div>
            <div class="lbr-grid2">
                <div class="lbr-f"><label>Tanggal lembur</label><input type="date" id="lbr-f-tanggal" value="${this._e(f.tanggal)}" onchange="lembur.onTanggal(this.value)"></div>
                ${oto ? `<div class="lbr-f"><label>Unit wilayah</label><select id="lbr-f-unit" onchange="lembur.setUnit(this.value)">${this._unitOpts()}</select></div>` : `                <div class="lbr-f"><label>Kategori hari</label><select id="lbr-f-kategori" onchange="lembur.setF('kategori', this.value)">${opt([['Hari Kerja Biasa', 'Hari Kerja Biasa'], ['Hari Libur Mingguan / Nasional', 'Hari Libur Mingguan / Nasional']], f.kategori)}</select></div>
                <div class="lbr-f"><label>Jam mulai rencana</label><input type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM (24 jam)" autocomplete="off" list="ssc-time-options" value="${this._e(f.jamMulai)}" oninput="lembur.setJam('jamMulai', this)" onblur="lembur.setJam('jamMulai', this, true)"></div>
                <div class="lbr-f"><label>Jam selesai rencana</label><input type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM (24 jam)" autocomplete="off" list="ssc-time-options" value="${this._e(f.jamSelesai)}" oninput="lembur.setJam('jamSelesai', this)" onblur="lembur.setJam('jamSelesai', this, true)"></div>`}
            </div>
            <div class="lbr-f"><label>Lokasi pelaksanaan</label><select onchange="lembur.setF('lokasi', this.value)">${opt([['Kantor', 'Kantor (geofencing aktif)'], ['Lapangan', 'Lapangan / Site (GPS wajib)']], f.lokasi)}</select></div>
            <div class="lbr-f"><label>Alasan / urgensi lembur</label><textarea oninput="lembur.setF('alasan', this.value, true)" placeholder="Mengapa lembur ini diperlukan?">${this._e(f.alasan)}</textarea></div>
            <div class="lbr-f"><label style="display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:0;font-size:.82rem;color:#334155;"><input type="checkbox" style="width:auto;" ${f.darurat ? 'checked' : ''} onchange="lembur.setDarurat(this.checked)"> Gangguan Darurat / Operasional (boleh diajukan mendadak, wajib berita acara)</label></div>
            <div class="lbr-f" id="lbr-ba" style="display:${f.darurat ? 'block' : 'none'};"><label>Berita acara gangguan</label><textarea oninput="lembur.setF('beritaAcara', this.value, true)" placeholder="Uraikan gangguan yang terjadi, lokasi, dan dampaknya...">${this._e(f.beritaAcara)}</textarea></div>
            <div class="lbr-lbl" style="margin:6px 0;">${oto ? 'Karyawan pelaksana (otomatis dari jadwal jaga)' : 'Karyawan pelaksana &amp; target output'}</div>
            <div id="lbr-cand" class="lbr-cand"></div>
            <div id="lbr-sum" style="margin-top:12px;"></div>
            <div class="lbr-acts"><button class="lbr-btn" onclick="lembur.pratinjau()"><i class="fas fa-eye"></i> Pratinjau Dokumen</button>
            <button class="lbr-btn pri" id="lbr-kirim" onclick="lembur.kirimSpl()" style="flex:1;"><i class="fas fa-rocket"></i> Terbitkan SPL &amp; Kirim Notifikasi</button></div>
        </div>`;
    },

    setF(k, v, tanpaRender) {
        this.form[k] = v;
        this._paintSummary();
    },
    // Input jam 24 jam murni (HH:MM) - menggantikan <input type="time"> yang formatnya ikut
    // OS/browser (bisa tampil AM/PM). Mengetik: ":" otomatis disisipkan; saat keluar field
    // (final=true) nilai dilengkapi & dibatasi ke 00:00-23:59.
    setJam(k, el, final) {
        const digits = el.value.replace(/\D/g, '').slice(0, 4);
        if (!final) {
            el.value = digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits;
            if (/^([01]\d|2[0-3]):[0-5]\d$/.test(el.value)) this.setF(k, el.value);
            return;
        }
        if (!digits) { this.setF(k, ''); return; }
        let hh, mm;
        if (digits.length <= 2) { hh = parseInt(digits, 10); mm = 0; }
        else { hh = parseInt(digits.slice(0, 2), 10); mm = parseInt(digits.slice(2, 4).padEnd(2, '0'), 10); }
        hh = Math.min(isNaN(hh) ? 0 : hh, 23);
        mm = Math.min(isNaN(mm) ? 0 : mm, 59);
        el.value = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
        this.setF(k, el.value);
    },
    setJenis(v) {
        this.form.jenis = v === 'otomatis' ? 'otomatis' : 'terencana';
        this.cand = []; this.candInfo = '';
        this.render();
        this.loadCand();
    },
    setUnit(v) { this.form.unit = v; this.loadCand(); },
    _unitOpts() {
        const u = this.otoUnits || [];
        return `<option value="">Semua unit wilayah</option>` + u.map(x => `<option value="${this._e(x)}"${x === this.form.unit ? ' selected' : ''}>${this._e(x)}</option>`).join('');
    },
    setNominal(id, v) { this.form.nominal[id] = String(v || '').replace(/[^\d.]/g, ''); },
    setDarurat(v) {
        this.form.darurat = !!v;
        const b = this._$('lbr-ba');
        if (b) b.style.display = v ? 'block' : 'none';
        this._paintSummary();
    },
    onTanggal(v) {
        this.form.tanggal = v;
        this._autoKategori();
        const k = this._$('lbr-f-kategori');
        if (k) k.value = this.form.kategori;
        this.loadCand();
    },

    async loadCand() {
        const f = this.form;
        if (!f || !f.tanggal) return;
        const box = this._$('lbr-cand');
        if (box) box.innerHTML = '<div class="lbr-box"><i class="fas fa-spinner fa-spin"></i> Memuat daftar karyawan tim...</div>';
        try {
            if (f.jenis === 'otomatis') {
                const r = await api.request('getSplOtoCandidates', { tanggal: f.tanggal, unit: f.unit, ...api._pbAuth() });
                if (!r || !r.success) throw new Error((r && r.error) || 'Gagal memuat jadwal jaga');
                this.cand = r.data.karyawan || [];
                this.otoUnits = r.data.units || [];
                this.candInfo = r.data.libur ? `Tanggal ini hari libur (${r.data.libur}). SPL Otomatis tidak berlaku di hari libur, gunakan SPL Terencana.` : (r.data.catatan || '');
                const su = this._$('lbr-f-unit');
                if (su) su.innerHTML = this._unitOpts();
            } else {
                const r = await api.request('getSplCandidates', { tanggal: f.tanggal, ...api._pbAuth() });
                if (!r || !r.success) throw new Error((r && r.error) || 'Gagal memuat daftar karyawan');
                this.cand = r.data.karyawan || [];
                this.candInfo = r.data.disembunyikan ? `${r.data.disembunyikan} karyawan tidak ditampilkan karena sedang Cuti/Sakit/Izin pada tanggal ini.` : '';
                Object.keys(f.pilih).forEach(id => { if (!this.cand.some(c => c.id === id)) delete f.pilih[id]; });
            }
        } catch (e) {
            this.cand = [];
            this.candInfo = e.message || 'Gagal memuat daftar karyawan';
        }
        this._paintCand();
        this._paintSummary();
    },

    _paintCand() {
        const box = this._$('lbr-cand');
        if (!box) return;
        const f = this.form;
        if (!this.cand.length) {
            box.innerHTML = `<div class="lbr-box warn">${this._e(this.candInfo || (f.jenis === 'otomatis' ? 'Tidak ada karyawan terjadwal jaga yang memiliki lembur pada tanggal dan unit ini.' : 'Belum ada karyawan di tim Anda yang tersedia pada tanggal ini.'))}</div>`;
            return;
        }
        if (f.jenis === 'otomatis') {
            box.innerHTML = this.cand.map((c, i) => `<div class="lbr-c on"><div class="lbr-c-h" style="cursor:default;"><span><b>${this._e(c.nama)}</b><small>${this._e(c.unitWilayah)} &bull; ${this._e(c.sesi)} &bull; lembur ${this._e(c.jamMulai)} - ${this._e(c.jamSelesai)} (${this._dur(c.durasiMenit)})${c.tanggal !== f.tanggal ? ' &bull; ' + this._e(this._tgl(c.tanggal)) : ''} &bull; tercatat: hari itu ${(c.terpakaiHariMenit / 60).toFixed(1)} jam, minggu itu ${(c.terpakaiMingguMenit / 60).toFixed(1)} jam</small></span></div>
                <input type="text" inputmode="numeric" autocomplete="off" style="margin-top:6px;" placeholder="Upah manual (Rp) - kosongkan agar dihitung otomatis" value="${this._e((f.nominal || {})[c.id] || '')}" oninput="lembur.setNominal('${this._e(c.id)}', this.value)"></div>`).join('') + (this.candInfo ? `<div class="lbr-box warn">${this._e(this.candInfo)}</div>` : '');
            return;
        }
        box.innerHTML = this.cand.map(c => {
            const on = f.pilih[c.id] !== undefined;
            return `<div class="lbr-c${on ? ' on' : ''}"><label class="lbr-c-h"><input type="checkbox" ${on ? 'checked' : ''} onchange="lembur.pilihKaryawan('${this._e(c.id)}', this.checked)">
                <span><b>${this._e(c.nama)}</b><small>${this._e(c.jabatan)} &bull; lembur tercatat: hari itu ${(c.terpakaiHariMenit / 60).toFixed(1)} jam, minggu itu ${(c.terpakaiMingguMenit / 60).toFixed(1)} jam</small></span></label>
                ${on ? `<textarea placeholder="Uraian tugas / target output untuk ${this._e(c.nama)}" oninput="lembur.setUraian('${this._e(c.id)}', this.value)">${this._e(f.pilih[c.id])}</textarea>` : ''}
                ${on && f.jenis === 'otomatis' ? `<input type="text" inputmode="numeric" autocomplete="off" style="margin-top:6px;" placeholder="Upah manual (Rp) - kosongkan agar dihitung otomatis" value="${this._e((f.nominal || {})[c.id] || '')}" oninput="lembur.setNominal('${this._e(c.id)}', this.value)">` : ''}</div>`;
        }).join('') + (this.candInfo ? `<div class="lbr-box warn">${this._e(this.candInfo)}</div>` : '');
    },
    pilihKaryawan(id, on) {
        if (on) this.form.pilih[id] = this.form.pilih[id] || '';
        else { delete this.form.pilih[id]; if (this.form.nominal) delete this.form.nominal[id]; }
        this._paintCand();
        this._paintSummary();
    },
    setUraian(id, v) { this.form.pilih[id] = v; },

    _durasiForm() {
        const f = this.form;
        const a = (f.jamMulai || '').split(':'), b = (f.jamSelesai || '').split(':');
        if (a.length < 2 || b.length < 2) return 0;
        return (+b[0] * 60 + +b[1]) - (+a[0] * 60 + +a[1]);
    },

    _paintSummary() {
        const el = this._$('lbr-sum');
        if (!el || !this.form) return;
        const f = this.form;
        if (f.jenis === 'otomatis') { this._paintSummaryOto(el); return; }
        const dur = this._durasiForm();
        const warn = [];
        let butuh = false;
        if (dur <= 0) warn.push('Jam selesai harus setelah jam mulai.');
        if (dur > 660) warn.push('Durasi maksimal 11 jam per hari.');
        const dipilih = this.cand.filter(c => f.pilih[c.id] !== undefined);
        dipilih.forEach(c => {
            if (f.kategori === 'Hari Kerja Biasa' && c.terpakaiHariMenit + dur > 240) { butuh = true; warn.push(`${c.nama}: melebihi 4 jam pada hari itu → butuh persetujuan Manajer.`); }
            if (c.terpakaiMingguMenit + dur > 1080) { butuh = true; warn.push(`${c.nama}: melebihi 18 jam pada minggu itu → butuh persetujuan Manajer.`); }
        });
        if (this.ctx && this.ctx.emp && this.ctx.bolehDivisi) butuh = false;
        if (!f.darurat && f.tanggal && f.jamMulai) {
            const sisa = (this._mulaiMs(f.tanggal, f.jamMulai) - this._now()) / 60000;
            if (sisa < 120) warn.push(sisa < 0 ? 'Jam mulai sudah lewat. Pilih "Gangguan Darurat / Operasional" bila ini kejadian mendadak.' : 'SPL harus diinput minimal 2 jam sebelum lembur dimulai.');
        }
        el.innerHTML = `<div class="lbr-sum"><span class="lbr-st acc"><i class="fas fa-clock"></i> ${dur > 0 ? this._dur(dur) : '-'}</span>
            <span class="lbr-st ${dipilih.length ? 'acc' : 'off'}"><i class="fas fa-users"></i> ${dipilih.length} karyawan</span>
            <span class="lbr-st ${butuh ? 'wait' : 'done'}">${butuh ? 'Butuh persetujuan Manajer' : 'Langsung terbit'}</span>${f.jenis === 'otomatis' ? '<span class="lbr-st acc"><i class="fas fa-bolt"></i> Otomatis: tanpa absen</span>' : ''}</div>
            ${warn.map(w => `<div class="lbr-box warn" style="margin:4px 0;">${this._e(w)}</div>`).join('')}`;
    },

    _paintSummaryOto(el) {
        const f = this.form;
        const warn = [];
        let butuh = false;
        const grup = {};
        this.cand.forEach(c => {
            grup[`${c.tanggal}|${c.jamMulai}|${c.jamSelesai}`] = c;
            if (c.terpakaiHariMenit + c.durasiMenit > 240) { butuh = true; warn.push(`${c.nama}: melebihi 4 jam pada hari itu → butuh persetujuan Manajer.`); }
            if (c.terpakaiMingguMenit + c.durasiMenit > 1080) { butuh = true; warn.push(`${c.nama}: melebihi 18 jam pada minggu itu → butuh persetujuan Manajer.`); }
        });
        if (this.ctx && this.ctx.emp && this.ctx.bolehDivisi) butuh = false;
        if (!f.darurat) {
            Object.keys(grup).forEach(k => {
                const c = grup[k];
                const sisa = (this._mulaiMs(c.tanggal, c.jamMulai) - this._now()) / 60000;
                if (sisa < 120) warn.push(sisa < 0 ? `Lembur ${c.jamMulai} sudah lewat. Pilih "Gangguan Darurat / Operasional" bila ini kejadian mendadak.` : `Lembur ${c.jamMulai} kurang dari 2 jam lagi: SPL harus diinput minimal 2 jam sebelum mulai.`);
            });
        }
        const n = Object.keys(grup).length;
        el.innerHTML = `<div class="lbr-sum"><span class="lbr-st acc"><i class="fas fa-users"></i> ${this.cand.length} karyawan</span>
            <span class="lbr-st ${n ? 'acc' : 'off'}"><i class="fas fa-file-lines"></i> ${n} SPL</span>
            <span class="lbr-st ${butuh ? 'wait' : 'done'}">${butuh ? 'Butuh persetujuan Manajer' : 'Langsung terbit'}</span><span class="lbr-st acc"><i class="fas fa-bolt"></i> Otomatis: tanpa absen</span></div>
            ${warn.map(w => `<div class="lbr-box warn" style="margin:4px 0;">${this._e(w)}</div>`).join('')}`;
    },

    _draft() {
        const f = this.form;
        if (f.jenis === 'otomatis') {
            const nominal = {};
            this.cand.forEach(c => { if ((f.nominal || {})[c.id]) nominal[c.id] = f.nominal[c.id]; });
            return { jenis: 'otomatis', tanggal: f.tanggal, unit: f.unit, lokasi: f.lokasi, alasan: f.alasan.trim(), darurat: f.darurat, beritaAcara: f.beritaAcara.trim(), nominal: nominal, pelaksana: [] };
        }
        return {
            jenis: f.jenis, tanggal: f.tanggal, kategori: f.kategori, jamMulai: f.jamMulai, jamSelesai: f.jamSelesai, lokasi: f.lokasi,
            alasan: f.alasan.trim(), darurat: f.darurat, beritaAcara: f.beritaAcara.trim(),
            pelaksana: Object.keys(f.pilih).map(id => ({ userId: id, uraian: (f.pilih[id] || '').trim(), nominal: f.jenis === 'otomatis' ? ((f.nominal || {})[id] || '') : '' }))
        };
    },

    async kirimSpl() {
        const d = this._draft();
        if (!d.tanggal) { this._toast('error', 'Tanggal lembur wajib diisi'); return; }
        if (d.jenis === 'otomatis' ? !this.cand.length : !d.pelaksana.length) { this._toast('error', d.jenis === 'otomatis' ? 'Tidak ada karyawan terjadwal jaga yang bisa diberi SPL pada tanggal ini' : 'Pilih minimal 1 karyawan pelaksana'); return; }
        if (!d.alasan) { this._toast('error', 'Alasan / urgensi lembur wajib diisi'); return; }
        const kosong = d.jenis === 'otomatis' ? [] : d.pelaksana.filter(p => !p.uraian);
        if (kosong.length) { this._toast('error', 'Lengkapi uraian tugas untuk semua karyawan yang dipilih.'); return; }
        const r = await this._kirim('createSpl', d, null, true);
        if (!r) return;
        const x = r.data || {};
        if (x.butuhApproval) {
            this._toast('info', `SPL ${x.nomorSurat} dikirim ke Manajer untuk persetujuan (melebihi kuota).`);
        } else {
            this._toast('success', `SPL ${x.nomorSurat} terbit. Notifikasi dikirim ke karyawan.` + (d.jenis === 'otomatis' ? ' (SPL Otomatis: lembur tercatat setelah karyawan menerima.)' : ''));
        }
        this.form = null; this.cand = [];
        this.tab = 'tim';
        await this.loadCtx(true);
        this.loadTab(false);
    },

    pratinjau() {
        const d = this._draft();
        const me = (this.ctx && this.ctx.emp) || {};
        if (d.jenis === 'otomatis') {
            if (!this.cand.length) { this._toast('error', 'Belum ada karyawan terjadwal jaga untuk dipratinjau'); return; }
            const grup = {};
            this.cand.forEach(c => { (grup[`${c.tanggal}|${c.jamMulai}|${c.jamSelesai}`] = grup[`${c.tanggal}|${c.jamMulai}|${c.jamSelesai}`] || []).push(c); });
            const html = Object.keys(grup).map(k => { const g = grup[k]; return this._docHtml({
                nomorSurat: '... / SPL / ... / ... / ' + (d.tanggal || '').slice(0, 4), pemberiNama: me.nama, pemberiNik: me.nik, pemberiJabatan: me.jabatan, bagian: me.bagian,
                jenis: 'otomatis', tanggal: g[0].tanggal, kategori: 'Hari Kerja Biasa', jamMulai: g[0].jamMulai, jamSelesai: g[0].jamSelesai, durasiMenit: g[0].durasiMenit, lokasi: d.lokasi, alasan: d.alasan,
                status: 'Pratinjau', details: g.map(c => ({ userNama: c.nama, userNik: c.nik, userJabatan: c.jabatan, uraian: 'Jaga sesuai jadwal (' + c.sesi + ') - SPL Otomatis', status: 'menunggu_konfirmasi' }))
            }, false); }).join('<div style="page-break-after:always;"></div>');
            this._buka(html);
            return;
        }
        const spl = {
            nomorSurat: '... / SPL / ... / ... / ' + (d.tanggal || '').slice(0, 4), pemberiNama: me.nama, pemberiNik: me.nik, pemberiJabatan: me.jabatan, bagian: me.bagian,
            jenis: d.jenis, tanggal: d.tanggal, kategori: d.kategori, jamMulai: d.jamMulai, jamSelesai: d.jamSelesai, durasiMenit: this._durasiForm(), lokasi: d.lokasi, alasan: d.alasan,
            status: 'Pratinjau', details: d.pelaksana.map(p => { const c = this.cand.find(k => k.id === p.userId) || {}; return { userNama: c.nama, userNik: c.nik, userJabatan: c.jabatan, uraian: p.uraian, status: 'menunggu_konfirmasi' }; })
        };
        this._buka(this._docHtml(spl, false));
    },

    // ── TAB: SPL Tim Saya ───────────────────────────────────
    _panelTim() {
        const list = this.data.tim || [];
        let h = this._barBulan();
        if (!list.length) return h + '<div class="lbr-empty"><i class="fas fa-folder-open"></i><p>Belum ada SPL yang Anda terbitkan pada bulan ini.</p></div>';
        return h + `<div class="lbr-list one">${list.map(s => this._kartuTim(s)).join('')}</div>`;
    },

    _kartuTim(s) {
        const dets = s.details.map(d => this._barisPelaksana(s, d)).join('');
        return `<div class="lbr-card lbr-spl act">
            <div class="lbr-spl-top"><div><div class="lbr-no">${this._e(s.nomorSurat)}</div>
            <div class="lbr-when">${this._e(this._tgl(s.tanggal))} &bull; ${this._e(s.jamMulai)} - ${this._e(s.jamSelesai)} (${this._dur(s.durasiMenit)})${this._jenisBadge(s)}</div></div>${this._stHdr(s.status)}</div>
            <div class="lbr-meta"><span><i class="fas fa-calendar-day"></i>${this._e(s.kategori)}</span><span><i class="fas fa-location-dot"></i>${this._e(s.lokasi)}</span></div>
            <div class="lbr-box"><b>Alasan:</b> ${this._e(s.alasan)}${s.darurat ? `<br><b>Berita acara:</b> ${this._e(s.beritaAcara)}` : ''}</div>
            ${s.status === 'Menunggu Approval' ? `<div class="lbr-box warn"><b>Menunggu persetujuan Manajer</b> - ${this._e(s.alasanApproval)}</div>` : ''}
            ${s.status === 'Ditolak' ? `<div class="lbr-box bad"><b>Ditolak ${this._e(s.approverNama)}:</b> ${this._e(s.approverNote)}</div>` : ''}
            ${dets}
            <div class="lbr-acts"><button class="lbr-btn sm" onclick="lembur.cetak('${s.id}')"><i class="fas fa-print"></i> Cetak SPL</button>
            ${s.canCancel ? `<button class="lbr-btn sm" onclick="lembur.batal('${s.id}')"><i class="fas fa-ban"></i> Batalkan SPL</button>` : ''}</div>
        </div>`;
    },

    _barisPelaksana(s, d) {
        let real = '';
        if (d.clockInAt) {
            real = `<div style="font-size:.78rem;margin-top:6px;"><b>Realisasi:</b> ${this._hm(d.clockInAt)}${d.clockOutAt ? ' s/d ' + this._hm(d.clockOutAt) : ' (berjalan)'} WITA${d.clockOutAt ? ` &bull; aktual ${this._dur(d.durasiAktualMenit)} &bull; efektif ${this._dur(d.durasiEfektifMenit)}` : ''}</div>
                <div class="lbr-links">${d.clockInFoto ? `<a href="${this._e(d.clockInFoto)}" target="_blank" rel="noopener">Foto masuk</a>` : ''}${d.clockOutFoto ? `<a href="${this._e(d.clockOutFoto)}" target="_blank" rel="noopener">Foto selesai</a>` : ''}${d.lampiranUrl ? `<a href="${this._e(d.lampiranUrl)}" target="_blank" rel="noopener">Lampiran bukti</a>` : ''}</div>
                <div style="font-size:.72rem;color:#64748B;margin-top:3px;">GPS masuk: ${this._e(d.clockInKoordinat || '-')}${d.clockInInfo ? ' &bull; ' + this._e(d.clockInInfo) : ''}${d.clockOutKoordinat ? ' &bull; GPS selesai: ' + this._e(d.clockOutKoordinat) : ''}</div>`;
        }
        if (d.fotoKegiatanUrl) real += `<div style="font-size:.78rem;margin-top:6px;"><b>Foto kegiatan:</b> <a href="${this._e(d.fotoKegiatanUrl)}" target="_blank" rel="noopener">lihat foto</a>${d.fotoKegiatanSaat ? ' &bull; dikirim ' + this._e(d.fotoKegiatanSaat) + ' lembur' : ''}${d.fotoKegiatanAt ? ' (' + this._e(this._hm(d.fotoKegiatanAt)) + ' WITA)' : ''}${d.fotoKegiatanKet ? '<br>' + this._e(d.fotoKegiatanKet) : ''}</div>`;
        else if (d.status === 'diterima' && s.status === 'Terbit') real += '<div style="font-size:.78rem;margin-top:6px;color:#92400E;"><i class="fas fa-camera"></i> Menunggu foto kegiatan dari pelaksana.</div>';
        if (s.jenis === 'otomatis') {
            if (d.nominalManual) real += `<div style="font-size:.78rem;margin-top:6px;"><b>Upah manual:</b> ${this._rp(d.nominalManual)}</div>`;
            if (d.status === 'terverifikasi') real += `<div style="font-size:.78rem;margin-top:6px;"><b>Tercatat otomatis:</b> ${this._dur(d.durasiEfektifMenit)}${d.nominalUpah !== undefined ? ' &bull; upah ' + this._rp(d.nominalUpah) : ''}</div>`;
        }
        const lap = d.laporan ? `<div class="lbr-box" style="margin-top:6px;"><b>Laporan karyawan:</b> ${this._e(d.laporan)}</div>` : '';
        let ver = '';
        if (d.canVerify) {
            const lebih = d.durasiAktualMenit > d.durasiEfektifMenit;
            ver = `${lebih ? `<label style="display:flex;gap:8px;align-items:center;font-size:.78rem;margin-top:8px;"><input type="checkbox" id="lbr-pp-${d.id}"> Setujui perpanjangan (bayar sesuai durasi aktual ${this._dur(d.durasiAktualMenit)})</label>` : ''}
                <div class="lbr-acts two"><button class="lbr-btn ok sm" onclick="lembur.verifikasi('${d.id}','setuju')"><i class="fas fa-check"></i> Verifikasi &amp; Setujui</button>
                <button class="lbr-btn sm" onclick="lembur.verifikasi('${d.id}','revisi')"><i class="fas fa-rotate-left"></i> Minta Revisi</button></div>`;
        }
        const tol = d.status === 'ditolak' ? `<div class="lbr-box bad" style="margin-top:6px;"><b>Alasan menolak:</b> ${this._e(d.alasanTolak)}</div>` : '';
        const rev = d.status === 'revisi' ? `<div class="lbr-box bad" style="margin-top:6px;"><b>Revisi diminta:</b> ${this._e(d.catatanVerifikasi)}</div>` : '';
        return `<div class="lbr-pel"><div class="lbr-pel-h"><b>${this._e(d.userNama)}</b>${this._stDet(d)}</div>
            <small>${this._e(d.uraian)}</small>${real}${lap}${tol}${rev}${ver}</div>`;
    },

    async verifikasi(id, aksi) {
        let catatan = '';
        if (aksi === 'revisi') {
            catatan = await this._prompt({ judul: 'Minta Revisi Laporan', info: 'Jelaskan bagian yang perlu diperbaiki karyawan.', label: 'Catatan revisi', tombol: 'Kirim Revisi', min: 5 });
            if (catatan === null) return;
        }
        const pp = this._$('lbr-pp-' + id);
        const ok = await this._kirim('reviewSpl', { detailId: id, aksi, catatan, perpanjang: !!(pp && pp.checked) },
            aksi === 'setuju' ? 'Lembur terverifikasi dan masuk perhitungan payroll.' : 'Permintaan revisi dikirim.');
        if (ok) this.loadTab(true, true);
    },

    async batal(id) {
        const alasan = await this._prompt({ judul: 'Batalkan SPL', info: 'Semua pelaksana akan diberi tahu bahwa SPL ini dibatalkan.', label: 'Alasan pembatalan (opsional)', tombol: 'Batalkan SPL', bad: true, min: 0 });
        if (alasan === null) return;
        const ok = await this._kirim('cancelSpl', { id, alasan }, 'SPL dibatalkan.');
        if (ok) { await this.loadCtx(true); this.loadTab(true, true); }
    },

    // ── TAB: Persetujuan ────────────────────────────────────
    _panelPersetujuan() {
        const list = this.data.persetujuan || [];
        if (!list.length) return '<div class="lbr-empty"><i class="fas fa-circle-check"></i><p>Tidak ada SPL yang menunggu persetujuan Anda.</p></div>';
        return `<div class="lbr-list one">${list.map(s => `<div class="lbr-card lbr-spl act">
            <div class="lbr-spl-top"><div><div class="lbr-no">${this._e(s.nomorSurat)}</div>
            <div class="lbr-when">${this._e(this._tgl(s.tanggal))} &bull; ${this._e(s.jamMulai)} - ${this._e(s.jamSelesai)} (${this._dur(s.durasiMenit)})${this._jenisBadge(s)}</div></div>${this._stHdr(s.status)}</div>
            <div class="lbr-meta"><span><i class="fas fa-user-tie"></i>Pemberi: <b>${this._e(s.pemberiNama)}</b></span><span><i class="fas fa-calendar-day"></i>${this._e(s.kategori)}</span><span><i class="fas fa-location-dot"></i>${this._e(s.lokasi)}</span></div>
            <div class="lbr-box warn"><b>Mengapa butuh persetujuan:</b> ${this._e(s.alasanApproval)}</div>
            <div class="lbr-box"><b>Alasan lembur:</b> ${this._e(s.alasan)}${s.darurat ? `<br><b>Berita acara:</b> ${this._e(s.beritaAcara)}` : ''}</div>
            ${s.details.map(d => `<div class="lbr-pel"><div class="lbr-pel-h"><b>${this._e(d.userNama)}</b></div><small>${this._e(d.uraian)}</small></div>`).join('')}
            ${s.canApprove ? `<div class="lbr-acts two"><button class="lbr-btn ok" onclick="lembur.putuskan('${s.id}','setuju')"><i class="fas fa-check"></i> Setujui</button>
            <button class="lbr-btn bad" onclick="lembur.putuskan('${s.id}','tolak')"><i class="fas fa-xmark"></i> Tolak</button></div>` : ''}
        </div>`).join('')}</div>`;
    },

    async putuskan(id, aksi) {
        let catatan = '';
        if (aksi === 'tolak') {
            catatan = await this._prompt({ judul: 'Tolak SPL', info: 'Catatan akan dikirim ke pemberi perintah.', label: 'Catatan penolakan', tombol: 'Tolak SPL', bad: true, min: 5 });
            if (catatan === null) return;
        }
        const ok = await this._kirim('approveSplManager', { id, aksi, catatan }, aksi === 'setuju' ? 'SPL disetujui dan diterbitkan.' : 'SPL ditolak.');
        if (ok) { await this.loadCtx(true); this.loadTab(true, true); }
    },

    // ── TAB: Divisi / Rekap (tabel) ─────────────────────────
    _baris(tab) {
        const rows = [];
        (this.data[tab] || []).forEach(s => s.details.forEach(d => rows.push({ s, d })));
        return rows;
    },

    _panelTabel(tab) {
        const rows = this._baris(tab);
        const rekap = tab === 'rekap';
        const ver = rows.filter(r => r.d.status === 'terverifikasi');
        const menit = ver.reduce((n, r) => n + (r.d.durasiEfektifMenit || 0), 0);
        const nominal = ver.reduce((n, r) => n + (r.d.nominalUpah || 0), 0);
        const extra = `<button class="lbr-btn" onclick="lembur.exportExcel('${tab}', this)"><i class="fas fa-file-excel"></i> Export Excel</button>`;
        let h = this._barBulan(extra) + `<div class="lbr-stats">
            <div class="lbr-card lbr-stat"><b>${new Set(rows.map(r => r.s.id)).size}</b><small>SPL</small></div>
            <div class="lbr-card lbr-stat"><b>${rows.length}</b><small>Penugasan</small></div>
            <div class="lbr-card lbr-stat"><b>${this._dur(menit)}</b><small>Durasi efektif terverifikasi</small></div>
            ${rekap ? `<div class="lbr-card lbr-stat"><b>${this._rp(nominal)}</b><small>Estimasi upah lembur</small></div>` : ''}</div>`;
        if (!rows.length) return h + '<div class="lbr-empty"><i class="fas fa-folder-open"></i><p>Tidak ada data lembur pada bulan ini.</p></div>';
        h += `<div class="lbr-card lbr-tbl-wrap"><table class="lbr-tbl"><thead><tr><th>Nomor SPL</th><th>Tanggal</th><th>Pelaksana</th><th>Bagian</th><th>Rencana</th><th>Status</th><th>Efektif</th>${rekap ? '<th>Estimasi Upah</th>' : ''}<th></th></tr></thead><tbody>
            ${rows.map(r => `<tr><td>${this._e(r.s.nomorSurat)}${this._jenisBadge(r.s)}</td><td>${this._e(this._tgl(r.s.tanggal))}</td><td><b>${this._e(r.d.userNama)}</b><br><small style="color:#64748B;">oleh ${this._e(r.s.pemberiNama)}</small></td>
            <td>${this._e(r.s.bagian)}</td><td>${this._e(r.s.jamMulai)} - ${this._e(r.s.jamSelesai)}</td><td>${r.s.status === 'Terbit' ? this._stDet(r.d) : this._stHdr(r.s.status)}</td>
            <td>${r.d.status === 'terverifikasi' ? this._dur(r.d.durasiEfektifMenit) : '-'}</td>${rekap ? `<td>${r.d.status === 'terverifikasi' && r.d.nominalUpah !== undefined ? this._rp(r.d.nominalUpah) : '-'}${r.d.canEditUpah ? ` <button class="lbr-btn sm" title="Edit upah" onclick="lembur.editUpah('${r.d.id}', ${Number(r.d.nominalUpah) || 0})"><i class="fas fa-pen"></i></button>` : ''}</td>` : ''}
            <td><button class="lbr-btn sm" onclick="lembur.cetak('${r.s.id}', '${tab}')"><i class="fas fa-print"></i></button></td></tr>`).join('')}
            </tbody></table></div>`;
        return h;
    },

    async editUpah(id, lama) {
        const isi = await this._prompt({ judul: 'Edit Estimasi Upah', info: 'Nilai saat ini: ' + this._rp(lama), label: 'Upah baru (Rp), contoh: 150000 atau 150.000', tombol: 'Simpan', min: 1 });
        if (isi === null) return;
        const bersih = isi.replace(/^rp\.?\s*/i, '');
        if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(bersih)) { this._toast('error', 'Isi dengan angka bulat, tanpa koma.'); return; }
        const ok = await this._kirim('updateSplUpah', { detailId: id, nominal: bersih.replace(/\./g, '') }, 'Estimasi upah diperbarui.');
        if (ok) this.loadTab(true, true);
    },

    _ensureXlsx() {
        if (typeof XLSX !== 'undefined') return Promise.resolve();
        if (this._xlsx) return this._xlsx;
        this._xlsx = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
            s.onload = () => resolve();
            s.onerror = () => { this._xlsx = null; reject(new Error('Gagal memuat pustaka pembuat Excel.')); };
            document.head.appendChild(s);
        });
        return this._xlsx;
    },

    async exportExcel(tab, btn) {
        const rows = this._baris(tab);
        if (!rows.length) { this._toast('error', 'Tidak ada data untuk diexport'); return; }
        if (btn) btn.disabled = true;
        try {
            await this._ensureXlsx();
            const head = ['Nomor SPL', 'Tanggal', 'Bagian', 'Pemberi Perintah', 'Pelaksana', 'NIK', 'Kategori Hari', 'Lokasi', 'Rencana Mulai', 'Rencana Selesai', 'Status', 'Clock-In', 'Clock-Out', 'Durasi Aktual (menit)', 'Durasi Efektif (menit)', 'Estimasi Upah', 'Uraian Tugas', 'Laporan', 'Jenis SPL'];
            const aoa = [head].concat(rows.map(({ s, d }) => [s.nomorSurat, s.tanggal, s.bagian, s.pemberiNama, d.userNama, d.userNik, s.kategori, s.lokasi, s.jamMulai, s.jamSelesai,
                (this.DET[d.status] || [d.status])[0], this._hm(d.clockInAt), this._hm(d.clockOutAt), d.durasiAktualMenit || 0, d.durasiEfektifMenit || 0, d.nominalUpah !== undefined ? d.nominalUpah : '', d.uraian, d.laporan, s.jenis === 'otomatis' ? 'Otomatis' : 'Terencana']));
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!cols'] = head.map((h, i) => ({ wch: i >= 16 && i <= 17 ? 40 : 18 }));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Lembur');
            XLSX.writeFile(wb, `Rekap_Lembur_${this.bulan}.xlsx`);
        } catch (e) {
            this._toast('error', e.message || 'Gagal export Excel');
        } finally {
            if (btn) btn.disabled = false;
        }
    },

    // ── Dokumen SPL (cetak) ─────────────────────────────────
    cetak(id, tab) {
        let spl = null;
        [tab, 'saya', 'tim', 'persetujuan', 'divisi', 'rekap'].forEach(t => {
            if (!spl && t && this.data[t]) spl = this.data[t].filter(x => String(x.id) === String(id))[0] || null;
        });
        if (!spl) { this._toast('error', 'Data SPL tidak ditemukan'); return; }
        this._buka(this._docHtml(spl, true));
    },

    _buka(html) {
        const w = window.open('', '_blank');
        if (!w) { this._toast('error', 'Pop-up diblokir browser. Izinkan pop-up lalu coba lagi.'); return; }
        w.document.write(html);
        w.document.close();
    },

    _docHtml(s, auto) {
        const e = x => this._e(x);
        const cek = ok => ok ? '[ X ]' : '[&nbsp;&nbsp;]';
        const libur = s.kategori && s.kategori.indexOf('Libur') !== -1;
        const dets = s.details || [];
        const baris = dets.map((d, i) => `<tr><td style="text-align:center;">${i + 1}.</td><td>${e(d.userNama)}</td><td>${e(d.userNik)}</td><td>${e(d.userJabatan)}</td><td>${e(d.uraian)}</td></tr>`).join('')
            || '<tr><td style="text-align:center;">1.</td><td></td><td></td><td></td><td></td></tr>';
        const real = dets.map(d => `<tr><td>${e(d.userNama)}</td><td>${s.jamMulai ? e(s.jamMulai) : '...'} - ${e(s.jamSelesai || '...')} WITA<br>(${this._dur(s.durasiMenit)})</td>
            <td>${d.clockInAt ? this._hm(d.clockInAt) + ' - ' + this._hm(d.clockOutAt) + ' WITA' : 'Tanpa absen (foto kegiatan)'}</td><td>${d.status === 'terverifikasi' ? this._dur(d.durasiEfektifMenit) : (d.clockOutAt ? this._dur(d.durasiEfektifMenit) + ' (menunggu verifikasi)' : '-')}</td></tr>`).join('');
        const satu = dets.length === 1 ? dets[0].userNama : '';
        const kolom = (judul, nama, jab) => `<td style="text-align:center;width:33%;"><b>${judul}</b><br><br><br><br>( ${e(nama) || '.................................'} )<br><b>${jab}</b></td>`;
        return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>SPL ${e(s.nomorSurat)}</title>
            <style>@page{size:A4;margin:16mm}body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#111;line-height:1.5}
            h2{text-align:center;margin:0;font-size:16px;letter-spacing:.5px}.no{text-align:center;font-weight:bold;margin:2px 0 14px}
            h4{margin:14px 0 6px;font-size:12.5px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #444;padding:5px 7px;vertical-align:top;text-align:left}
            th{background:#e5e7eb}.kv td{border:none;padding:2px 4px}.kv td:first-child{width:30%;font-weight:bold}.ttd td{border:none;padding-top:8px}
            .wm{color:#b91c1c;text-align:center;font-weight:bold;margin-bottom:6px}
            .bar{position:sticky;top:0;display:flex;gap:8px;justify-content:flex-end;padding:8px 0;margin-bottom:8px;background:#fff;border-bottom:1px solid #ddd}
            .bar button{font:600 13px Arial,sans-serif;padding:8px 16px;border-radius:8px;border:1px solid #1b365d;cursor:pointer;background:#1b365d;color:#fff}
            .bar button.sec{background:#fff;color:#1b365d}
            @media print{.bar{display:none}}</style></head><body>
            <div class="bar"><button class="sec" onclick="window.close()">Tutup</button><button onclick="window.print()">&#128424; Cetak / Simpan PDF</button></div>
            ${s.status === 'Pratinjau' ? '<div class="wm">PRATINJAU - BELUM DITERBITKAN</div>' : ''}
            <h2>SURAT PERINTAH LEMBUR (SPL)</h2><div class="no">Nomor: ${e(s.nomorSurat)}</div>
            <h4>1. IDENTITAS PEMBERI PERINTAH KERJA</h4>
            <table class="kv"><tr><td>Nama Lengkap</td><td>: ${e(s.pemberiNama)}</td></tr><tr><td>NIP / ID Karyawan</td><td>: ${e(s.pemberiNik)}</td></tr>
            <tr><td>Jabatan</td><td>: ${e(s.pemberiJabatan)}</td></tr><tr><td>Divisi / Bagian</td><td>: ${e(s.bagian)}</td></tr></table>
            <h4>2. DAFTAR KARYAWAN PELAKSANA LEMBUR</h4>
            <table><thead><tr><th style="width:36px;">No</th><th>Nama Karyawan</th><th>NIP / ID</th><th>Jabatan</th><th>Uraian Tugas / Target Output</th></tr></thead><tbody>${baris}</tbody></table>
            <h4>3. WAKTU PELAKSANAAN &amp; DASAR KEBUTUHAN LEMBUR</h4>
            <table class="kv"><tr><td>Hari / Tanggal Lembur</td><td>: ${e(this._tgl(s.tanggal, true))}</td></tr>
            <tr><td>Kategori Hari</td><td>: ${cek(!libur)} Hari Kerja Biasa &nbsp;&nbsp; ${cek(libur)} Hari Libur Mingguan / Libur Nasional</td></tr>
            <tr><td>Rencana Jam Lembur</td><td>: Pukul ${e(s.jamMulai)} s/d ${e(s.jamSelesai)} WITA (Estimasi Total: ${(s.durasiMenit / 60).toFixed(1).replace('.', ',')} Jam)</td></tr>
            <tr><td>Lokasi Kerja Lembur</td><td>: ${cek(s.lokasi === 'Kantor')} Kantor Utama / Cabang &nbsp; ${cek(s.lokasi === 'Lapangan')} Lapangan / Site &nbsp; ${cek(s.lokasi === 'Remote')} Remote</td></tr>
            <tr><td>Alasan / Urgensi Lembur</td><td>: ${e(s.alasan)}</td></tr></table>
            <h4>4. LEMBAR REALISASI &amp; VERIFIKASI HASIL (DIISI SETELAH LEMBUR SELESAI)</h4>
            <table><thead><tr><th>Pelaksana</th><th>Rencana (Sesuai SPL)</th><th>Realisasi (Aktual Absensi Sistem)</th><th>Total Durasi Efektif</th></tr></thead><tbody>${real || '<tr><td colspan="4">&nbsp;</td></tr>'}</tbody></table>
            <table class="ttd" style="margin-top:22px;"><tr>${kolom('Diajukan Oleh,', s.pemberiNama, 'Asmen / Jafung')}${kolom('Diterima &amp; Dilaksanakan Oleh,', satu, 'Karyawan Pelaksana')}${kolom('Diverifikasi &amp; Disetujui Oleh,', s.approverNama || '', 'Kepala Divisi / HRD')}</tr></table>
            ${auto ? '<script>window.onload=function(){window.print();};<\/script>' : ''}</body></html>`;
    },

    // ── pengirim & dialog ───────────────────────────────────
    async _kirim(action, payload, okMsg, kembalikan) {
        const ov = document.createElement('div');
        ov.className = 'lbr-ov';
        ov.innerHTML = '<div class="lbr-dlg" style="text-align:center;max-width:280px;"><i class="fas fa-spinner fa-spin" style="font-size:1.6rem;color:#1b365d;"></i><p style="margin:10px 0 0;">Menyimpan...</p></div>';
        document.body.appendChild(ov);
        let r = null;
        try {
            r = await api.request(action, { ...payload, ...api._pbAuth() });
        } catch (e) {
            r = { success: false, error: e.message || 'Terjadi kesalahan' };
        }
        ov.remove();
        if (!r || !r.success) {
            this._toast('error', (r && r.error) || 'Gagal menyimpan');
            return kembalikan ? null : false;
        }
        if (okMsg) this._toast('success', okMsg);
        return kembalikan ? r : true;
    },

    _prompt(o) {
        return new Promise(resolve => {
            const ov = document.createElement('div');
            ov.className = 'lbr-ov';
            ov.innerHTML = `<div class="lbr-dlg"><h3>${this._e(o.judul)}</h3><p>${this._e(o.info || '')}</p>
                <label class="lbr-lbl">${this._e(o.label || '')}</label><textarea id="lbr-pr-t"></textarea>
                <div class="lbr-acts two" style="margin-top:12px;"><button class="lbr-btn" id="lbr-pr-x">Batal</button><button class="lbr-btn ${o.bad ? 'bad' : 'pri'}" id="lbr-pr-ok">${this._e(o.tombol || 'Kirim')}</button></div></div>`;
            document.body.appendChild(ov);
            const t = ov.querySelector('#lbr-pr-t');
            t.focus();
            ov.querySelector('#lbr-pr-x').onclick = () => { ov.remove(); resolve(null); };
            ov.querySelector('#lbr-pr-ok').onclick = () => {
                const v = t.value.trim();
                if (v.length < (o.min || 0)) { this._toast('error', 'Isian terlalu singkat.'); return; }
                ov.remove();
                resolve(v);
            };
        });
    },

    // Kamera depan + GPS. Foto diberi cap waktu & koordinat, dikecilkan, lalu dikirim sebagai JPEG base64.
    _ambilFoto(judul) {
        return new Promise(resolve => {
            let stream = null, pos = null, fotoSiap = false, pakaiFile = false;
            const ov = document.createElement('div');
            ov.className = 'lbr-ov';
            ov.innerHTML = `<div class="lbr-dlg"><h3>${this._e(judul)}</h3><p>Wajah harus terlihat jelas. Foto otomatis diberi cap waktu dan lokasi.</p>
                <div id="lbr-gps" class="lbr-gps"><i class="fas fa-spinner fa-spin"></i> Mencari lokasi GPS...</div>
                <div class="lbr-cam" id="lbr-cam"><video id="lbr-vid" autoplay playsinline muted></video></div>
                <input type="file" id="lbr-file" accept="image/*" capture="user" style="display:none">
                <div class="lbr-acts two"><button class="lbr-btn" id="lbr-cx">Batal</button><button class="lbr-btn pri" id="lbr-snap" disabled><i class="fas fa-camera"></i> Ambil Foto</button></div></div>`;
            document.body.appendChild(ov);
            const gps = ov.querySelector('#lbr-gps'), snap = ov.querySelector('#lbr-snap'), vid = ov.querySelector('#lbr-vid'), file = ov.querySelector('#lbr-file');
            const siap = () => { snap.disabled = !(pos && fotoSiap); };
            const tutup = h => { if (stream) stream.getTracks().forEach(t => t.stop()); ov.remove(); resolve(h); };

            const cariGps = () => {
                gps.className = 'lbr-gps'; gps.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Mencari lokasi GPS...';
                if (!navigator.geolocation) { gps.className = 'lbr-gps bad'; gps.textContent = 'Perangkat ini tidak mendukung GPS.'; return; }
                navigator.geolocation.getCurrentPosition(p => {
                    pos = { lat: p.coords.latitude, lng: p.coords.longitude, akurasi: p.coords.accuracy };
                    gps.className = 'lbr-gps ok';
                    gps.innerHTML = `<i class="fas fa-location-dot"></i> GPS terkunci (akurasi ±${Math.round(p.coords.accuracy)} m)`;
                    siap();
                }, err => {
                    pos = null; gps.className = 'lbr-gps bad';
                    gps.innerHTML = `${err && err.code === 1 ? 'Izin lokasi ditolak. Aktifkan izin lokasi untuk situs ini.' : 'Lokasi belum terbaca. Aktifkan GPS.'} <a href="#" id="lbr-gps-ulang" style="font-weight:700;">Coba lagi</a>`;
                    const u = gps.querySelector('#lbr-gps-ulang');
                    if (u) u.onclick = ev => { ev.preventDefault(); cariGps(); };
                    siap();
                }, { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 });
            };
            cariGps();

            const kameraGagal = () => {
                pakaiFile = true; fotoSiap = true;
                ov.querySelector('#lbr-cam').innerHTML = '<div style="color:#fff;padding:20px;text-align:center;font-size:.85rem;">Kamera tidak dapat dibuka. Tekan tombol di bawah untuk mengambil selfie dengan kamera bawaan perangkat.</div>';
                snap.innerHTML = '<i class="fas fa-camera"></i> Buka Kamera'; siap();
            };
            if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
                navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 } }, audio: false }).then(s => {
                    stream = s; vid.srcObject = s; fotoSiap = true; siap();
                }).catch(kameraGagal);
            } else { kameraGagal(); }

            const proses = (src, w, h) => {
                const maks = 640, k = Math.min(1, maks / Math.max(w, h));
                const c = document.createElement('canvas');
                c.width = Math.round(w * k); c.height = Math.round(h * k);
                const g = c.getContext('2d');
                g.drawImage(src, 0, 0, c.width, c.height);
                const waktu = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Makassar', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).replace(/\./g, ':');
                const bar = Math.max(34, Math.round(c.height * 0.07));
                g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, c.height - bar, c.width, bar);
                g.fillStyle = '#fff'; g.font = `${Math.round(bar * 0.36)}px Arial`; g.textBaseline = 'middle';
                g.fillText(waktu + ' WITA', 8, c.height - bar * 0.7);
                g.fillText(pos.lat.toFixed(6) + ', ' + pos.lng.toFixed(6), 8, c.height - bar * 0.28);
                tutup({ foto: c.toDataURL('image/jpeg', 0.7), lat: pos.lat, lng: pos.lng, akurasi: pos.akurasi });
            };
            file.onchange = () => {
                const f = file.files && file.files[0];
                if (!f) return;
                const img = new Image();
                img.onload = () => proses(img, img.naturalWidth, img.naturalHeight);
                img.onerror = () => this._toast('error', 'Foto tidak dapat dibaca.');
                img.src = URL.createObjectURL(f);
            };
            snap.onclick = () => {
                if (!pos) { this._toast('error', 'Lokasi GPS belum terkunci.'); return; }
                if (pakaiFile) { file.click(); return; }
                if (!vid.videoWidth) { this._toast('error', 'Kamera belum siap.'); return; }
                proses(vid, vid.videoWidth, vid.videoHeight);
            };
            ov.querySelector('#lbr-cx').onclick = () => tutup(null);
        });
    }
};

window.lembur = lembur;
window.initLembur = () => lembur.init();

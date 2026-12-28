/**
 * Portal Karyawan - Permintaan Barang
 * PT. Tirta Agung Amuntai
 *
 * Menggantikan aplikasi Permintaan Barang yang dulu terpisah (link Apps Script).
 * Backend: Permintaan.gs. Alur persetujuan dibentuk otomatis dari data karyawan
 * (Asmen penyetuju, Manajer bagian, Manajer Umum, Manajer Keuangan, Direktur,
 * lalu Pejabat Pengadaan - yang dicentang di Edit Karyawan > tab Kekaryawanan).
 */
const permintaanBarang = {
    ctx: null,          // { me, pengadaanList, preview }
    list: null,         // { saya, menunggu, riwayat, semua, stats }
    katalog: [],
    tab: 'ringkasan',
    filterSemua: 'Semua',
    filterBulan: '',     // 'yyyy-mm' untuk tab Rekap Permintaan (kosong = bulan ini)
    loading: false,
    error: '',
    detail: null,       // permintaan yang sedang dibuka
    detailTtd: {},
    _itemSeq: 0,
    editing: null,      // permintaan ditolak yang sedang diperbaiki (mode ajukan ulang)
    _submitting: false,
    _sig: null,

    // ── Util ───────────────────────────────────────────────
    _e(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    _root() { return document.getElementById('pb-root'); },
    _statusChip(s) {
        const cls = s === 'Disetujui' ? 'ok' : (s === 'Ditolak' ? 'no' : 'wait');
        const ic = s === 'Disetujui' ? 'fa-circle-check' : (s === 'Ditolak' ? 'fa-circle-xmark' : 'fa-hourglass-half');
        return `<span class="pb-chip pb-chip-${cls}"><i class="fas ${ic}"></i> ${this._e(s)}</span>`;
    },
    _tglIndo(t) {
        const b = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const p = String(t || '').split('/');
        return p.length === 3 ? `${parseInt(p[0], 10)} ${b[parseInt(p[1], 10) - 1]} ${p[2]}` : (t || '');
    },

    // ── Init ───────────────────────────────────────────────
    async init(opsi) {
        const root = this._root();
        if (!root) return;
        // [PERCEPATAN 21 Des 2026] Setelah kirim, data pengguna (ctx) tidak berubah - cukup muat ulang DAFTAR (1 permintaan
        // ke server, bukan 2). Tampilan langsung berganti ke "Memuat..." supaya tidak terasa menggantung.
        const hanyaDaftar = !!(opsi && opsi.hanyaDaftar && this.ctx);
        if (!this.ctx || hanyaDaftar) root.innerHTML = '<div class="pb-empty"><i class="fas fa-spinner fa-spin"></i><p>Memuat...</p></div>';
        this.loading = true;
        this.error = '';
        try {
            const [c, l] = await Promise.all([hanyaDaftar ? Promise.resolve({ success: true, data: this.ctx }) : api.getPermintaanContext(), api.getPermintaanBarangList()]);
            if (!c || !c.success) throw new Error((c && c.error) || 'Gagal memuat data pengguna');
            if (!l || !l.success) throw new Error((l && l.error) || 'Gagal memuat daftar permintaan');
            this.ctx = c.data;
            this.list = l.data;
            if (window.notifications && notifications.refreshPermintaanBarang) notifications.refreshPermintaanBarang(l.data);
        } catch (e) {
            this.error = e.message || 'Gagal memuat data';
        }
        this.loading = false;
        if (!this._tabAllowed(this.tab)) this.tab = 'ringkasan';
        this.render();
        this._liveStart();
    },

    /** Punya hak persetujuan: Asmen, Manajer, Direktur, Pejabat Pengadaan, atau pernah/sedang ditunjuk di alur permintaan. */
    _isApprover() {
        if (!this.ctx || !this.ctx.me.hasEmployee) return false;
        const me = this.ctx.me;
        if (['asmen', 'manajer', 'direktur'].indexOf(String(me.role || '').toLowerCase()) !== -1) return true;
        if (me.isPengadaan) return true;
        return !!(this.list && ((this.list.menunggu || []).length || (this.list.riwayat || []).length));
    },

    _tabAllowed(t) {
        if (!this.ctx) return t === 'ringkasan';
        const me = this.ctx.me;
        if (t === 'baru' || t === 'saya' || t === 'rekapbulan') return !!me.bolehMengajukan;
        if (t === 'menunggu' || t === 'riwayat') return this._isApprover();
        if (t === 'semua') return !!me.rekap;
        return true;
    },

    setTab(t) {
        if (t !== 'baru') { this.editing = null; this._submitBase = null; }
        this.tab = t;
        this.render();
        if (t === 'baru') this._initForm();
        const pc = document.querySelector('.page-content');
        if (pc) pc.scrollTop = 0;
    },

    // ── Render utama ───────────────────────────────────────
    render() {
        const root = this._root();
        if (!root) return;
        const hero = `
            <div class="pb-hero"><div class="pb-hero-ic"><i class="fas fa-box-open"></i></div>
            <div><h2>Permintaan Barang</h2><p>${this.ctx && this.ctx.me.rekap ? 'Rekap seluruh permintaan barang dari karyawan.' : 'Ajukan permintaan barang dan pantau persetujuannya sampai Pejabat Pengadaan.'}</p></div></div>`;
        if (this.error) {
            root.innerHTML = `${hero}<div class="pb-alert pb-alert-err"><i class="fas fa-triangle-exclamation"></i> ${this._e(this.error)}</div>
                <button class="pb-btn pb-btn-primary" onclick="permintaanBarang.init()"><i class="fas fa-rotate"></i> Coba lagi</button>`;
            return;
        }
        if (!this.ctx || !this.list) return;
        const me = this.ctx.me;
        const nMenunggu = this.list.menunggu.length;
        const tabs = [
            ['ringkasan', 'fa-gauge', 'Ringkasan'],
            me.bolehMengajukan && ['baru', 'fa-plus-circle', 'Buat Permintaan'],
            me.bolehMengajukan && ['saya', 'fa-list', 'Permintaan Saya'],
            me.bolehMengajukan && ['rekapbulan', 'fa-calendar-days', 'Rekap Permintaan'],
            this._isApprover() && ['menunggu', 'fa-stamp', 'Perlu Persetujuan' + (nMenunggu ? ` <span class="pb-badge">${nMenunggu}</span>` : '')],
            this._isApprover() && ['riwayat', 'fa-clock-rotate-left', 'Riwayat Persetujuan'],
            me.rekap && ['semua', 'fa-folder-open', 'Semua Permintaan']
        ].filter(Boolean);
        const tabHtml = tabs.map(t =>
            `<button type="button" class="pb-tab ${this.tab === t[0] ? 'active' : ''}" onclick="permintaanBarang.setTab('${t[0]}')"><i class="fas ${t[1]}"></i> ${t[2]}</button>`
        ).join('');

        let body = '';
        if (this.tab === 'ringkasan') body = this._renderRingkasan();
        else if (this.tab === 'baru') body = this._renderForm();
        else if (this.tab === 'saya') body = this._renderList(this.list.saya, 'Anda belum pernah membuat permintaan barang.', false, true);
        else if (this.tab === 'rekapbulan') body = this._renderRekapBulan();
        else if (this.tab === 'menunggu') body = this._renderList(this.list.menunggu, 'Tidak ada permintaan yang menunggu persetujuan Anda.', true);
        else if (this.tab === 'riwayat') body = this._renderList(this.list.riwayat, 'Belum ada riwayat persetujuan.');
        else if (this.tab === 'semua') body = this._renderSemua();

        const warn = (!me.hasEmployee && !me.rekap)
            ? `<div class="pb-alert pb-alert-warn"><i class="fas fa-circle-info"></i> Akun admin ini belum terhubung ke data karyawan, jadi hanya bisa melihat dan menghapus permintaan.</div>` : '';
        // Pertahankan posisi geser tab (HP): render ulang tidak boleh mengembalikan tab ke awal.
        const oldTabs = root.querySelector('.pb-tabs');
        const keepX = oldTabs ? oldTabs.scrollLeft : 0;
        root.innerHTML = `${hero}${warn}<div class="pb-tabs">${tabHtml}</div>${body}`;
        const tabsEl = root.querySelector('.pb-tabs');
        const act = tabsEl && tabsEl.querySelector('.pb-tab.active');
        if (tabsEl) {
            tabsEl.scrollLeft = keepX;
            if (act) {
                const l = act.offsetLeft, r = l + act.offsetWidth;
                if (l < tabsEl.scrollLeft || r > tabsEl.scrollLeft + tabsEl.clientWidth) {
                    tabsEl.scrollLeft = l - (tabsEl.clientWidth - act.offsetWidth) / 2;
                }
            }
        }
    },

    _renderRingkasan() {
        const s = this.list.stats;
        const me = this.ctx.me;
        // Manajer hanya menyetujui: ringkasan menghitung keputusan Anda, bukan permintaan sendiri.
        const approverOnly = !me.rekap && !me.bolehMengajukan;
        const mine = st => this.list.riwayat.filter(r => r.steps.some(x => String(x.userId) === String(me.id) && x.status === st)).length;
        const judul = me.rekap ? 'Rekap seluruh permintaan' : (approverOnly ? 'Persetujuan Anda' : 'Permintaan Anda');
        const cards = (approverOnly ? [
            ['Total Diproses', this.list.riwayat.length, 'fa-box', 'blue'],
            ['Perlu Persetujuan', this.list.menunggu.length, 'fa-hourglass-half', 'amber'],
            ['Anda Setujui', mine('Disetujui'), 'fa-circle-check', 'green'],
            ['Anda Tolak', mine('Ditolak'), 'fa-circle-xmark', 'red']
        ] : [
            ['Total', s.total, 'fa-box', 'blue'],
            ['Menunggu', s.menunggu, 'fa-hourglass-half', 'amber'],
            ['Disetujui', s.disetujui, 'fa-circle-check', 'green'],
            ['Ditolak', s.ditolak, 'fa-circle-xmark', 'red']
        ]).map(c => `<div class="pb-stat pb-stat-${c[3]}"><i class="fas ${c[2]}"></i><div><b>${c[1]}</b><span>${c[0]}</span></div></div>`).join('');
        const perlu = this.list.menunggu.length
            ? `<div class="pb-alert pb-alert-warn"><i class="fas fa-stamp"></i> Ada <b>${this.list.menunggu.length}</b> permintaan yang menunggu persetujuan Anda.
               <button class="pb-btn pb-btn-sm" onclick="permintaanBarang.setTab('menunggu')">Lihat</button></div>` : '';
        const terbaru = (me.rekap ? this.list.semua : (approverOnly ? this.list.menunggu.concat(this.list.riwayat) : this.list.saya)).slice(0, 5);
        return `${perlu}
            <div class="pb-card"><h3 class="pb-h3">${judul}</h3><div class="pb-stats">${cards}</div></div>
            <div class="pb-card"><h3 class="pb-h3">${approverOnly ? 'Permintaan Terkini' : 'Permintaan Terbaru'}</h3>
            ${terbaru.length ? this._rows(terbaru) : '<div class="pb-empty"><i class="fas fa-inbox"></i><p>Belum ada permintaan.</p></div>'}</div>`;
    },

    _rows(arr, own) {
        return arr.map(r => {
            const n = r.items.length;
            const ringkas = r.items.slice(0, 2).map(i => this._e(i.nama)).join(', ') + (n > 2 ? ` +${n - 2} lainnya` : '');
            const giliran = r.status === 'Menunggu' && r.giliran
                ? `<small class="pb-giliran"><i class="fas fa-hourglass-half"></i> Menunggu: ${this._e(r.giliran)}</small>` : '';
            const rev = r.revisi ? ` <small class="pb-rev">revisi ke-${this._e(r.revisi)}</small>` : '';
            const deleg = r.delegasi
                ? `<small class="pb-deleg-line"><i class="fas fa-cart-shopping"></i> Pengadaan: ${r.delegasi.status === 'Selesai' ? 'semua barang sudah dibelikan' : (r.delegasi.status === 'Sebagian' ? `${this._e(r.delegasi.dibeli)} dari ${this._e(r.delegasi.total)} barang sudah dibelikan` : 'menunggu dibelikan Manajer Umum dan Kepegawaian')}</small>` : '';
            const tombol = own && r.status === 'Ditolak' ? `<div class="pb-row-act" onclick="event.stopPropagation()">
                    <button type="button" class="pb-btn pb-btn-sm pb-btn-primary" onclick="permintaanBarang.perbaiki('${this._e(r.id)}')"><i class="fas fa-pen"></i> Perbaiki</button>
                    <button type="button" class="pb-btn pb-btn-sm pb-btn-danger" onclick="permintaanBarang.hapus('${this._e(r.id)}')"><i class="fas fa-trash"></i> Hapus</button></div>` : '';
            return `<div class="pb-row" onclick="permintaanBarang.openDetail('${this._e(r.id)}')">
                <div class="pb-row-main">
                    <b>${this._e(r.nomor)}${rev}</b>
                    <span>${this._e(r.pemohonNama)} &middot; ${this._e(r.tanggal)}</span>
                    <small>${ringkas || '-'}</small>
                    ${giliran}
                    ${deleg}
                    ${tombol}
                </div>
                ${this._statusChip(r.status)}
            </div>`;
        }).join('');
    },

    _renderList(arr, kosong, aksi, own) {
        if (!arr.length) return `<div class="pb-card"><div class="pb-empty"><i class="fas fa-inbox"></i><p>${kosong}</p></div></div>`;
        return `<div class="pb-card">${aksi ? '<p class="pb-note">Ketuk permintaan untuk menyetujui atau menolak.</p>' : ''}${this._rows(arr, own)}</div>`;
    },

    /** Rekap barang yang diajukan user per bulan (hanya nama barang + total jumlah; yang ditolak tidak dihitung). */
    _renderRekapBulan() {
        const nama = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const ym = t => { const p = String(t || '').split('/'); return p.length === 3 ? p[2] + '-' + String(p[1]).padStart(2, '0') : ''; };
        const now = new Date();
        const skrg = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
        const bulan = this.filterBulan || skrg;
        const set = {}; set[skrg] = 1;
        (this.list.saya || []).forEach(r => { const k = ym(r.tanggal); if (k) set[k] = 1; });
        const opt = Object.keys(set).sort().reverse().map(k => {
            const [y, m] = k.split('-');
            return `<option value="${k}" ${k === bulan ? 'selected' : ''}>${nama[parseInt(m, 10) - 1]} ${y}</option>`;
        }).join('');
        const reqs = (this.list.saya || []).filter(r => ym(r.tanggal) === bulan && r.status !== 'Ditolak');
        const agg = {};
        reqs.forEach(r => (r.items || []).forEach(it => {
            const key = String(it.nama || '').trim().toLowerCase() + '|' + String(it.satuan || '').trim().toLowerCase();
            if (!agg[key]) agg[key] = { nama: String(it.nama || '').trim(), satuan: it.satuan || '', jumlah: 0 };
            agg[key].jumlah += Number(it.jumlah) || 0;
        }));
        const rows = Object.keys(agg).map(k => agg[k]).sort((a, b) => a.nama.localeCompare(b.nama));
        const tabel = rows.length ? `<div style="overflow-x:auto"><table class="pb-table"><thead><tr><th style="width:48px">No</th><th>Nama Barang</th><th style="width:110px">Jumlah</th></tr></thead><tbody>${
            rows.map((x, i) => `<tr><td class="c">${i + 1}</td><td>${this._e(x.nama)}</td><td class="c">${this._e(x.jumlah)} ${this._e(x.satuan)}</td></tr>`).join('')
        }</tbody></table></div>` : '<div class="pb-empty"><i class="fas fa-inbox"></i><p>Belum ada barang yang diajukan pada bulan ini.</p></div>';
        return `<div class="pb-card"><h3 class="pb-h3">Rekap Barang yang Diajukan</h3>
            <div class="pb-toolbar"><label>Bulan</label>
            <select onchange="permintaanBarang.filterBulan=this.value;permintaanBarang.render()">${opt}</select>
            <span class="pb-note">${reqs.length} permintaan &middot; ${rows.length} jenis barang</span></div>
            ${tabel}
            <p class="pb-note">Permintaan yang ditolak tidak dihitung.</p></div>`;
    },

    _renderSemua() {
        const f = this.filterSemua;
        const arr = this.list.semua.filter(r => f === 'Semua' || r.status === f);
        const opt = ['Semua', 'Menunggu', 'Disetujui', 'Ditolak'].map(o => `<option ${o === f ? 'selected' : ''}>${o}</option>`).join('');
        return `<div class="pb-card">
            <div class="pb-toolbar"><label>Status</label>
            <select onchange="permintaanBarang.filterSemua=this.value;permintaanBarang.render()">${opt}</select>
            <span class="pb-note">${arr.length} permintaan</span></div>
            ${arr.length ? this._rows(arr) : '<div class="pb-empty"><i class="fas fa-inbox"></i><p>Tidak ada data.</p></div>'}</div>`;
    },

    // ── Form buat permintaan ───────────────────────────────
    _renderForm() {
        const me = this.ctx.me;
        const chain = this.ctx.preview.map((s, i) =>
            `<li><span>${i + 1}</span><div><b>${this._e(s.jabatan)}</b>${s.nama ? `<small>${this._e(s.nama)}</small>` : ''}</div></li>`).join('');
        const ed = this.editing;
        const edInfo = ed ? `<div class="pb-alert pb-alert-warn"><i class="fas fa-pen"></i> <span>Memperbaiki permintaan <b>${this._e(ed.nomor)}</b> yang ditolak. Nomor tetap sama dan persetujuan langsung dilanjutkan ke approver yang menolak (tahap sebelumnya yang sudah menyetujui tidak diulang).${ed.catatan ? '<br>Alasan penolakan: ' + this._e(ed.catatan) : ''}</span></div>` : '';
        return `<div class="pb-card">
            <h3 class="pb-h3">${ed ? 'Perbaiki Permintaan Barang' : 'Form Permintaan Barang'}</h3>
            ${edInfo}
            <div class="pb-form-grid">
                <div><label>Nama Pemohon</label><input type="text" value="${this._e(me.nama)}" readonly></div>
                <div><label>Jabatan</label><input type="text" value="${this._e(me.jabatan || '-')}" readonly></div>
                <div><label>Bagian</label><input type="text" value="${this._e(me.bagian || '-')}" readonly></div>
                <div><label>Sub Bidang / Seksi <small>(otomatis dari profil, bisa diubah; dipakai di nomor surat)</small></label>
                    <input type="text" id="pb-subBidang" value="${this._e(ed ? ed.subBidang : (me.subBidang || ''))}" list="pb-subBidang-list" maxlength="80" autocomplete="off" placeholder="Pilih atau ketik sub bidang">
                    <datalist id="pb-subBidang-list">${(window.SubBidang ? SubBidang.optionsFor(me.bagian) : []).map(o => `<option value="${this._e(o)}">`).join('')}</datalist></div>
                <div><label>Unit Wilayah <small>(otomatis dari profil, bisa diubah)</small></label>
                    <input type="text" id="pb-wilayah" value="${this._e(ed ? ed.wilayah : (me.unitWilayah || ''))}" list="pb-wilayah-list" maxlength="80" autocomplete="off" placeholder="Pilih atau ketik unit wilayah">
                    <datalist id="pb-wilayah-list">${['BNA Amuntai', 'SPAM Alabio', 'SPAM Jarang Kuantan', 'SPAM Sungai Tabukan', 'SPAM Muara Tapus', 'SPAM Telaga Silaba', 'SPAM Rantau Bujur', 'SPAM Muara Baruh', 'SPAM Banjang', 'SPAM Tangkawang', 'SPAM Babirik', 'SPAM Danau Panggang', 'SPAM Paminggir'].map(o => `<option value="${this._e(o)}">`).join('')}</datalist></div>
            </div>
            <label class="pb-lbl">Keperluan / Alasan Kebutuhan</label>
            <textarea id="pb-keperluan" rows="3" placeholder="Jelaskan keperluan permintaan ini...">${this._e(ed ? ed.keperluan : '')}</textarea>

            <div class="pb-items-head"><b><i class="fas fa-boxes-stacked"></i> Daftar Barang</b>
                <button type="button" class="pb-btn pb-btn-sm" onclick="permintaanBarang.addItem()"><i class="fas fa-plus"></i> Tambah Barang</button></div>
            <div id="pb-items"></div>
            <datalist id="pb-katalog"></datalist>

            <label class="pb-lbl">Tanda Tangan Pemohon <span class="pb-req">Wajib</span></label>
            <div class="pb-sig-wrap"><canvas id="pb-sig-pemohon"></canvas></div>
            <button type="button" class="pb-btn pb-btn-sm" onclick="permintaanBarang._clearSignature('_sigP')"><i class="fas fa-eraser"></i> Hapus tanda tangan</button>

            <h4 class="pb-h4">Alur Persetujuan</h4>
            <ol class="pb-chain">${chain}</ol>
            <p class="pb-note">Alur dibentuk otomatis dari data kepegawaian Anda. Tahap yang sama dengan pemohon dilewati.</p>

            <div class="pb-actions">
                <button type="button" class="pb-btn pb-btn-primary" id="pb-submit" onclick="permintaanBarang.submit()"><i class="fas fa-paper-plane"></i> ${ed ? 'Ajukan Kembali' : 'Kirim Permintaan'}</button>
                <button type="button" class="pb-btn" onclick="permintaanBarang._drafHapus();permintaanBarang.setTab('${ed ? 'saya' : 'ringkasan'}')">Batal</button>
            </div>
        </div>`;
    },

    async _initForm() {
        this._initSignature('pb-sig-pemohon', '_sigP');
        this._itemSeq = 0;
        const draf = this.editing ? null : this._drafBaca();
        if (this.editing && this.editing.items.length) this.editing.items.forEach(it => this.addItem(it));
        else if (draf && draf.items.length) {
            draf.items.forEach(it => this.addItem(it));
            const set = (id, v) => { const el = document.getElementById(id); if (el && v) el.value = v; };
            set('pb-keperluan', draf.keperluan); set('pb-subBidang', draf.subBidang); set('pb-wilayah', draf.wilayah);
            toast.info('Draf permintaan yang belum terkirim dipulihkan. Foto barang dan tanda tangan perlu diisi ulang.');
        }
        else this.addItem();
        this._drafPasang();
        if (!this.katalog.length) {
            try {
                const r = await api.getKatalogBarangPermintaan();
                this.katalog = (r && r.success && r.data) || [];
            } catch (e) { this.katalog = []; }
        }
        const dl = document.getElementById('pb-katalog');
        if (dl) dl.innerHTML = this.katalog.map(k => `<option value="${this._e(k.nama)}">`).join('');
    },

    // ── Draf otomatis ──────────────────────────────────────
    // Isian form disimpan ke perangkat setiap kali berubah, supaya tidak hilang kalau sesi login berakhir
    // (tidak aktif >30 menit, login di perangkat lain) atau halaman ter-reload. Foto & tanda tangan tidak
    // disimpan (ukurannya besar). Draf dihapus setelah permintaan terkirim atau tombol Batal ditekan.
    DRAF_TTL_MS: 7 * 24 * 3600 * 1000,
    _drafKey() {
        const u = window.auth && auth.currentUser;
        return u ? 'pbDraf_' + (u.employeeId || u.id) : '';
    },
    _drafKumpul() {
        const val = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
        const items = [];
        document.querySelectorAll('#pb-items .pb-item').forEach(el => {
            items.push({
                nama: el.querySelector('.pb-i-nama').value, jumlah: el.querySelector('.pb-i-jumlah').value,
                satuan: el.querySelector('.pb-i-satuan').value, spesifikasi: el.querySelector('.pb-i-spek').value,
                keterangan: el.querySelector('.pb-i-ket').value
            });
        });
        const adaIsi = !!val('pb-keperluan') || items.some(i => i.nama || i.jumlah || i.satuan || i.spesifikasi || i.keterangan);
        return adaIsi ? { at: Date.now(), keperluan: val('pb-keperluan'), subBidang: val('pb-subBidang'), wilayah: val('pb-wilayah'), items } : null;
    },
    _drafSimpan() {
        clearTimeout(this._drafTimer);
        const key = this._drafKey();
        if (!key || this.editing || this.tab !== 'baru' || !document.getElementById('pb-items')) return;
        const d = this._drafKumpul();
        if (d) storage.set(key, d); else storage.remove(key);
    },
    _drafJadwal() {
        clearTimeout(this._drafTimer);
        this._drafTimer = setTimeout(() => this._drafSimpan(), 600);
    },
    _drafBaca() {
        const key = this._drafKey();
        const d = key ? storage.get(key) : null;
        if (!d || !Array.isArray(d.items) || (Date.now() - (d.at || 0)) > this.DRAF_TTL_MS) { if (key && d) storage.remove(key); return null; }
        return d;
    },
    _drafHapus() {
        this._submitBase = null; // form dibatalkan/selesai -> pengiriman berikutnya memakai token baru
        clearTimeout(this._drafTimer);
        const key = this._drafKey();
        if (key) storage.remove(key);
    },
    _drafPasang() {
        const root = this._root();
        if (root && !this.editing) { root.oninput = () => this._drafJadwal(); root.onchange = () => this._drafJadwal(); }
        if (!this._drafBound) {
            this._drafBound = true;
            // Simpan SEGERA saat halaman disembunyikan/ditutup (pesan sesi berakhir baru muncul sesudahnya).
            document.addEventListener('visibilitychange', () => { if (document.hidden) this._drafSimpan(); });
            window.addEventListener('pagehide', () => this._drafSimpan());
        }
    },

    addItem(pre) {
        const box = document.getElementById('pb-items');
        if (!box) return;
        if (box.children.length >= 50) { toast.error('Maksimal 50 barang per permintaan.'); return; }
        const id = ++this._itemSeq;
        const div = document.createElement('div');
        div.className = 'pb-item';
        div.id = 'pb-item-' + id;
        div.innerHTML = `
            <div class="pb-item-top"><span class="pb-item-no"></span>
                <button type="button" class="pb-icon-btn" title="Hapus barang" onclick="permintaanBarang.removeItem(${id})"><i class="fas fa-trash"></i></button></div>
            <div class="pb-item-grid">
                <div class="pb-span2"><label>Nama Barang *</label>
                    <input type="text" class="pb-i-nama" list="pb-katalog" placeholder="Nama barang" oninput="permintaanBarang.onNama(${id})" autocomplete="off"></div>
                <div><label>Jumlah *</label><input type="number" class="pb-i-jumlah" min="1" inputmode="numeric" placeholder="0"></div>
                <div><label>Satuan *</label><input type="text" class="pb-i-satuan" placeholder="Pcs, Unit, Meter..."></div>
                <div><label>Spesifikasi / Merek</label><input type="text" class="pb-i-spek"></div>
                <div><label>Keterangan</label><input type="text" class="pb-i-ket"></div>
                <div class="pb-span2 pb-foto-box"><label>Foto Barang (opsional, maks ${this.MAKS_FOTO} foto)</label>
                    <div class="pb-foto-row">
                        <label class="pb-btn pb-btn-sm pb-foto-pick" id="pb-foto-pick-${id}"><i class="fas fa-camera"></i> Tambah Foto
                            <input type="file" accept="image/*" multiple class="pb-i-fotofile" style="display:none" onchange="permintaanBarang.pilihFoto(${id}, this)"></label>
                        <span class="pb-foto-prev" id="pb-foto-prev-${id}"></span>
                    </div></div>
            </div>
            <div class="pb-hint" id="pb-hint-${id}"></div>`;
        box.appendChild(div);
        if (pre) {
            div.querySelector('.pb-i-nama').value = pre.nama || '';
            div.querySelector('.pb-i-jumlah').value = pre.jumlah || '';
            div.querySelector('.pb-i-satuan').value = pre.satuan || '';
            div.querySelector('.pb-i-spek').value = pre.spesifikasi || '';
            div.querySelector('.pb-i-ket').value = pre.keterangan || '';
            const fotoLama = pre.fotoIds && pre.fotoIds.length ? pre.fotoIds : (pre.fotoId ? [pre.fotoId] : []);
            if (fotoLama.length) { div._fotos = fotoLama.map(x => ({ id: x })); this._renderFotoPrev(id); }
        }
        this._renumber();
        if (this._drafBound) this._drafJadwal();
    },

    // ── Foto barang (maks 1 MB - kalau lebih besar otomatis dikompres) ──
    _fotoUrl(fotoId, lebar) {
        return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(fotoId) + '&sz=w' + (lebar || 1600);
    },

    MAKS_FOTO: 5,
    _fotoSrc(f, lebar) { return f.data || this._fotoUrl(f.id, lebar); },

    _renderFotoPrev(id) {
        const el = document.getElementById('pb-item-' + id);
        const box = document.getElementById('pb-foto-prev-' + id);
        if (!el || !box) return;
        const fotos = el._fotos || [];
        box.innerHTML = fotos.map((f, k) => `<span class="pb-foto-item"><img src="${this._fotoSrc(f, 200)}" alt="Foto barang ${k + 1}" class="pb-foto-thumb" onclick="permintaanBarang.lihatFoto(${id}, ${k})">
               <button type="button" class="pb-icon-btn" title="Hapus foto" onclick="permintaanBarang.hapusFoto(${id}, ${k})"><i class="fas fa-xmark"></i></button></span>`).join('');
        const pick = document.getElementById('pb-foto-pick-' + id);
        if (pick) pick.style.display = fotos.length >= this.MAKS_FOTO ? 'none' : '';
    },

    hapusFoto(id, k) {
        const el = document.getElementById('pb-item-' + id);
        if (!el || !el._fotos) return;
        el._fotos.splice(k, 1);
        this._renderFotoPrev(id);
    },

    lihatFoto(id, k) {
        const el = document.getElementById('pb-item-' + id);
        const f = el && el._fotos && el._fotos[k || 0];
        if (f) this._bukaFoto(this._fotoSrc(f, 1600));
    },

    _bukaFoto(src) {
        this._tutupFoto();
        const ov = document.createElement('div');
        ov.id = 'pb-foto-ov';
        ov.className = 'pb-overlay pb-overlay-top pb-foto-ov';
        ov.onclick = () => this._tutupFoto();
        ov.innerHTML = `<div class="pb-foto-view" onclick="event.stopPropagation()">
            <button type="button" class="pb-foto-close" title="Tutup" onclick="permintaanBarang._tutupFoto()"><i class="fas fa-xmark"></i></button>
            <img src="${src}" alt="Foto barang"></div>`;
        document.body.appendChild(ov);
    },

    _fotoIds(it) { return (it && it.fotoIds && it.fotoIds.length) ? it.fotoIds : (it && it.fotoId ? [it.fotoId] : []); },

    lihatFotoDetail(i, k) {
        const ids = this._fotoIds(this.detail && this.detail.items && this.detail.items[i]);
        if (ids[k || 0]) this._bukaFoto(this._fotoUrl(ids[k || 0], 1600));
    },

    _tutupFoto() {
        document.getElementById('pb-foto-ov')?.remove();
    },

    // Kompres gambar sampai <= 1 MB (perkecil sisi terpanjang & turunkan kualitas JPEG)
    _kompresFoto(file) {
        const BATAS = 1024 * 1024;
        return new Promise((resolve, reject) => {
            const fr = new FileReader();
            fr.onerror = () => reject(new Error('Gagal membaca foto'));
            fr.onload = () => {
                const asli = fr.result;
                const img = new Image();
                img.onerror = () => reject(new Error('File bukan gambar yang valid'));
                img.onload = () => {
                    // Gambar kecil & jenis aman -> pakai apa adanya
                    if (file.size <= BATAS && /^data:image\/(jpeg|png|webp)/.test(asli)) { resolve(asli); return; }
                    let sisi = Math.min(1600, Math.max(img.width, img.height));
                    let hasil = '';
                    for (let t = 0; t < 8; t++) {
                        const sk = Math.min(1, sisi / Math.max(img.width, img.height));
                        const c = document.createElement('canvas');
                        c.width = Math.max(1, Math.round(img.width * sk));
                        c.height = Math.max(1, Math.round(img.height * sk));
                        const ctx = c.getContext('2d');
                        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
                        ctx.drawImage(img, 0, 0, c.width, c.height);
                        for (const q of [0.85, 0.7, 0.55, 0.4]) {
                            hasil = c.toDataURL('image/jpeg', q);
                            if (Math.ceil((hasil.length - 23) * 3 / 4) <= BATAS) { resolve(hasil); return; }
                        }
                        sisi = Math.round(sisi * 0.75);
                    }
                    reject(new Error('Foto terlalu besar, gunakan foto lain'));
                };
                img.src = asli;
            };
            fr.readAsDataURL(file);
        });
    },

    async pilihFoto(id, input) {
        const el = document.getElementById('pb-item-' + id);
        const files = Array.from(input.files || []);
        input.value = '';
        if (!el || !files.length) return;
        el._fotos = el._fotos || [];
        const sisa = this.MAKS_FOTO - el._fotos.length;
        if (files.length > sisa) toast.error(`Maksimal ${this.MAKS_FOTO} foto per barang. ${sisa > 0 ? 'Hanya ' + sisa + ' foto pertama yang dipakai.' : ''}`);
        const box = document.getElementById('pb-foto-prev-' + id);
        if (box) box.insertAdjacentHTML('beforeend', '<small><i class="fas fa-spinner fa-spin"></i> Memproses foto...</small>');
        for (const file of files.slice(0, Math.max(0, sisa))) {
            if (!/^image\//.test(file.type)) { toast.error('File harus berupa gambar: ' + file.name); continue; }
            try { el._fotos.push({ data: await this._kompresFoto(file) }); }
            catch (e) { toast.error((e.message || 'Gagal memproses foto') + ': ' + file.name); }
        }
        this._renderFotoPrev(id);
    },

    removeItem(id) {
        const box = document.getElementById('pb-items');
        const el = document.getElementById('pb-item-' + id);
        if (!el || !box) return;
        if (box.children.length <= 1) { toast.warning('Minimal 1 barang.'); return; }
        el.remove();
        this._renumber();
        this._drafJadwal();
    },

    _renumber() {
        document.querySelectorAll('#pb-items .pb-item .pb-item-no').forEach((n, i) => { n.textContent = 'Barang ' + (i + 1); });
    },

    onNama(id) {
        const el = document.getElementById('pb-item-' + id);
        if (!el) return;
        const v = el.querySelector('.pb-i-nama').value.trim().toLowerCase();
        const hint = document.getElementById('pb-hint-' + id);
        if (v.length < 2) { hint.innerHTML = ''; return; }
        const exact = this.katalog.filter(k => k.nama.toLowerCase() === v)[0];
        const sat = el.querySelector('.pb-i-satuan');
        if (exact && !sat.value) sat.value = exact.satuan;
        const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        const n = norm(v);
        const tk = n.split(' ').filter(t => t.length >= 4);
        const cocok = k => {
            const m = norm(k.nama);
            return m === n || (n.length >= 3 && (m.indexOf(n) !== -1 || n.indexOf(m) !== -1)) || m.split(' ').some(t => t.length >= 4 && tk.indexOf(t) !== -1);
        };
        const rows = [];
        this.katalog.filter(cocok).forEach(k => k.riwayat.forEach(r => rows.push({ barang: k.nama, ...r })));
        rows.sort((a, b) => this._tglMs(b.tanggal) - this._tglMs(a.tanggal));
        this._rwRows = this._rwRows || {};
        this._rwSel = this._rwSel || {};
        this._rwRows[id] = rows;
        this._renderRiwayatForm(id);
    },

    // Wilayah sebuah baris riwayat: field `wilayah` dari server, atau (data lama) segmen terakhir "Bagian / Sub / Wilayah".
    _wilayahOf(r) {
        if (r.wilayah) return String(r.wilayah).trim();
        const p = String(r.unit || '').split(' / ');
        return (p[p.length - 1] || '').trim();
    },

    // Bagian sebuah baris riwayat: field `bagian` dari server, atau segmen pertama "Bagian / Sub / Wilayah".
    _bagianOf(r) {
        if (r.bagian) return String(r.bagian).trim();
        return (String(r.unit || '').split(' / ')[0] || '').trim();
    },

    // Bagian bawaan filter = bagian akun yang sedang membuka (cocok walau penulisannya beda,
    // mis. "Umum & Kepegawaian" = "UMUM DAN KEPEGAWAIAN"); kalau tidak ada yang cocok -> semua.
    _bagianDefault(all) {
        const me = (this.ctx && this.ctx.me) || {};
        const kunci = v => String(v || '').toLowerCase().replace(/&/g, ' dan ').replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/).filter(t => t && t !== 'dan' && t !== 'bagian' && t !== 'manajer' && t !== 'asmen');
        const opts = Array.from(new Set(all.map(r => this._bagianOf(r)).filter(Boolean)));
        const skor = (a, b) => {
            const ka = kunci(a), kb = kunci(b);
            if (!ka.length || !kb.length) return 0;
            if (ka.join('') === kb.join('')) return 100;
            return ka.filter(t => kb.indexOf(t) !== -1).length / Math.max(ka.length, kb.length);
        };
        for (const sumber of [me.bagian, me.jabatan]) {
            if (!sumber) continue;
            let best = '', bs = 0;
            opts.forEach(o => { const sc = skor(sumber, o); if (sc > bs) { bs = sc; best = o; } });
            if (bs >= 0.5) return best;
        }
        return '';
    },

    // Filter Bagian + Unit Wilayah. st = { bag, wil } (bag undefined = belum dipilih -> bawaan).
    // Mengembalikan { rows, filter, bag, wil }.
    _rwFilter(all, st, fn) {
        if (st.bag === undefined) {
            const d = this._bagianDefault(all);
            st.bag = d && all.some(r => this._bagianOf(r) === d) ? d : '';
        }
        const uniq = a => Array.from(new Set(a.filter(Boolean))).sort();
        const bagian = uniq(all.map(r => this._bagianOf(r)));
        if (st.bag && bagian.indexOf(st.bag) === -1) st.bag = '';
        const byBag = st.bag ? all.filter(r => this._bagianOf(r) === st.bag) : all;
        const wilayah = uniq(byBag.map(r => this._wilayahOf(r)));
        if (st.wil && wilayah.indexOf(st.wil) === -1) st.wil = '';
        const rows = st.wil ? byBag.filter(r => this._wilayahOf(r) === st.wil) : byBag;
        const opt = (list, sel, semua) => `<option value="">${semua}</option>` +
            list.map(w => `<option value="${this._e(w)}"${w === sel ? ' selected' : ''}>${this._e(w)}</option>`).join('');
        const filter = (bagian.length > 1 || wilayah.length > 1) ? `<div class="pb-riwayat-filters">
            <label class="pb-riwayat-filter">Bagian
                <select onchange="permintaanBarang.${fn}'bag', this.value)">${opt(bagian, st.bag, 'Semua bagian')}</select></label>
            <label class="pb-riwayat-filter">Unit Wilayah
                <select onchange="permintaanBarang.${fn}'wil', this.value)">${opt(wilayah, st.wil, 'Semua wilayah')}</select></label>
        </div>` : '';
        return { rows, filter };
    },

    // Isi kotak riwayat di form + filter Bagian & Unit Wilayah (pilihan tersimpan per barang).
    _renderRiwayatForm(id) {
        const hint = document.getElementById('pb-hint-' + id);
        if (!hint) return;
        const all = (this._rwRows && this._rwRows[id]) || [];
        this._rwSel = this._rwSel || {};
        const st = this._rwSel[id] = (this._rwSel[id] && typeof this._rwSel[id] === 'object') ? this._rwSel[id] : {};
        const { rows, filter } = this._rwFilter(all, st, 'filterRiwayat(' + id + ',');
        const judul = 'Riwayat permintaan barang ini sebelumnya:';
        hint.innerHTML = all.length
            ? (this._riwayatBox(rows.slice(0, 30), judul, filter)
                || `<div class="pb-riwayat"><div class="pb-riwayat-h"><i class="fas fa-triangle-exclamation"></i> ${judul}</div>${filter}<div class="pb-muted" style="font-size:.8rem;">Tidak ada riwayat untuk pilihan ini.</div></div>`)
            : '';
    },

    // Riwayat di modal approval (Asmen / Manajer / Direktur) + filter Bagian & Unit Wilayah.
    _riwayatDetailHtml(p) {
        const all = (p.riwayat || []).map(r => ({ ...r }));
        if (!all.length) return '';
        this._rwDetailSel = (this._rwDetailSel && typeof this._rwDetailSel === 'object') ? this._rwDetailSel : {};
        const { rows, filter } = this._rwFilter(all, this._rwDetailSel, 'filterRiwayatDetail(');
        const judul = 'Riwayat permintaan barang serupa sebelumnya:';
        return this._riwayatBox(rows, judul, filter)
            || `<div class="pb-riwayat"><div class="pb-riwayat-h"><i class="fas fa-triangle-exclamation"></i> ${judul}</div>${filter}<div style="font-size:.8rem;">Tidak ada riwayat untuk pilihan ini.</div></div>`;
    },

    filterRiwayatDetail(jenis, nilai) {
        const st = this._rwDetailSel = this._rwDetailSel || {};
        st[jenis] = nilai || '';
        if (jenis === 'bag') st.wil = '';
        const box = document.getElementById('pb-rw-detail');
        if (box && this.detail) box.innerHTML = this._riwayatDetailHtml(this.detail);
    },

    filterRiwayat(id, jenis, nilai) {
        this._rwSel = this._rwSel || {};
        const st = this._rwSel[id] = (this._rwSel[id] && typeof this._rwSel[id] === 'object') ? this._rwSel[id] : {};
        st[jenis] = nilai || '';
        if (jenis === 'bag') st.wil = '';
        this._renderRiwayatForm(id);
    },

    _tglMs(t) {
        const p = String(t || '').split('/');
        return p.length === 3 ? new Date(+p[2], +p[1] - 1, +p[0]).getTime() : 0;
    },

    _lalu(t) {
        const ms = this._tglMs(t);
        if (!ms) return '';
        const d = Math.floor((Date.now() - ms) / 86400000);
        return d <= 0 ? 'hari ini' : d + ' hari lalu';
    },

    _riwayatBox(rows, judul, filterHtml) {
        if (!rows.length) return '';
        const BATAS = 5;
        const tr = rows.map((r, i) => `<tr${i >= BATAS ? ' class="pb-r-extra" style="display:none"' : ''}>
            <td><b>${this._e(r.barang)}</b></td>
            <td class="c"><b>${this._e(r.jumlah)} ${this._e(r.satuan)}</b></td>
            <td>${this._e(r.pemohon)}</td>
            <td>${this._e(r.unit || r.bagian || '-')}</td>
            <td class="c">${this._e(r.tanggal)}<small>${this._e(this._lalu(r.tanggal))}</small></td>
            <td class="c">${this._statusChip(r.status)}</td></tr>`).join('');
        return `<div class="pb-riwayat"><div class="pb-riwayat-h"><i class="fas fa-triangle-exclamation"></i> ${this._e(judul)}</div>${filterHtml || ''}
            <div class="pb-scroll"><table class="pb-table"><thead><tr><th>Barang</th><th>Jumlah</th><th>Nama Pemohon</th><th>Unit/Bagian</th><th>Tanggal</th><th>Status</th></tr></thead><tbody>${tr}</tbody></table></div>${rows.length > BATAS ? `<button type="button" class="pb-riwayat-more" data-total="${rows.length - BATAS}" onclick="permintaanBarang._toggleRiwayat(this)"><span>Tampilkan ${rows.length - BATAS} lainnya</span> <i class="fas fa-chevron-down"></i></button>` : ''}</div>`;
    },

    // Tampilkan/sembunyikan riwayat di atas 5 baris pertama (supaya modal tidak memanjang ke bawah).
    _toggleRiwayat(btn) {
        const box = btn.closest('.pb-riwayat');
        if (!box) return;
        const buka = btn.getAttribute('data-open') !== '1';
        box.querySelectorAll('tr.pb-r-extra').forEach(tr => { tr.style.display = buka ? '' : 'none'; });
        btn.setAttribute('data-open', buka ? '1' : '0');
        btn.querySelector('span').textContent = buka ? 'Sembunyikan' : 'Tampilkan ' + btn.getAttribute('data-total') + ' lainnya';
        btn.querySelector('i').className = 'fas fa-chevron-' + (buka ? 'up' : 'down');
    },

    async submit() {
        if (this._submitting) return;
        const keperluan = (document.getElementById('pb-keperluan').value || '').trim();
        if (!keperluan) { toast.error('Keperluan permintaan wajib diisi.'); return; }
        const items = [];
        let ada = 0;
        document.querySelectorAll('#pb-items .pb-item').forEach(el => {
            const nama = el.querySelector('.pb-i-nama').value.trim();
            const jumlah = Number(el.querySelector('.pb-i-jumlah').value);
            const satuan = el.querySelector('.pb-i-satuan').value.trim();
            if (nama || el.querySelector('.pb-i-jumlah').value || satuan) ada++;
            if (nama && satuan && jumlah > 0) {
                const it = { nama, jumlah, satuan, spesifikasi: el.querySelector('.pb-i-spek').value.trim(), keterangan: el.querySelector('.pb-i-ket').value.trim() };
                if (el._fotos && el._fotos.length) it.fotos = el._fotos.map(f => f.data ? { data: f.data } : { id: f.id });
                items.push(it);
            }
        });
        if (!items.length) { toast.error('Isi minimal 1 barang lengkap (nama, jumlah, satuan).'); return; }
        if (items.length !== ada) { toast.error('Ada barang yang belum lengkap. Lengkapi atau hapus barang tersebut.'); return; }

        const ttdPemohon = this._exportSignature('_sigP');
        if (!ttdPemohon) { toast.error('Tanda tangan pemohon wajib diisi.'); return; }

        this._submitting = true;
        const btn = document.getElementById('pb-submit');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Mengirim...'; }
        try {
            // [TAMBAHAN 21 Des 2026] Token anti-ganda: sama untuk percobaan ulang dengan isi yang sama, jadi server
            // tidak membuat permintaan baru bila pengiriman sebelumnya ternyata sudah tersimpan (koneksi lambat).
            if (!this._submitBase) this._submitBase = 'pb' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
            const _isi = JSON.stringify([keperluan, items.map(i => [i.nama, i.jumlah, i.satuan, i.spesifikasi, i.keterangan, (i.fotos || []).length])]);
            let _h = 5381; for (let k = 0; k < _isi.length; k++) { _h = ((_h << 5) + _h + _isi.charCodeAt(k)) | 0; }
            const payload = {
                keperluan, items, ttdPemohon,
                subBidang: document.getElementById('pb-subBidang').value.trim(),
                wilayah: document.getElementById('pb-wilayah').value.trim(),
                clientToken: this._submitBase + '-' + (_h >>> 0).toString(36)
            };
            const res = this.editing
                ? await api.ajukanUlangPermintaanBarang({ ...payload, id: this.editing.id })
                : await api.buatPermintaanBarang(payload);
            if (!res || !res.success) {
                // Timeout/koneksi: server mungkin SUDAH menyimpan walau balasannya tidak sampai. Kirim ulang aman (token sama).
                if (res && res.userMessage) throw new Error(res.userMessage + ' Permintaan Anda mungkin sudah terkirim - cek tab "Permintaan Saya"; menekan Kirim lagi tidak akan membuat permintaan ganda.');
                throw new Error((res && res.error) || 'Gagal mengirim permintaan');
            }
            toast.success(res.message || 'Permintaan berhasil dibuat.');
            this._submitBase = null;
            this._drafHapus();
            this.editing = null;
            this.katalog = [];
            this.tab = 'saya';
            // Permintaan SUDAH tersimpan di titik ini - kegagalan memuat ulang daftar tidak boleh tampil sebagai "gagal kirim".
            try { await this.init({ hanyaDaftar: true }); } catch (e2) { console.error('Gagal memuat ulang daftar permintaan:', e2); }
        } catch (e) {
            toast.error(e.message || 'Gagal mengirim permintaan');
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-paper-plane"></i> ' + (this.editing ? 'Ajukan Kembali' : 'Kirim Permintaan'); }
        }
        this._submitting = false;
    },

    // ── Detail ─────────────────────────────────────────────
    // ── Pembaruan otomatis (hampir realtime) ───────────────
    // Selama halaman ini terbuka, status persetujuan dicek tiap LIVE_MS detik.
    // Kalau manajer baru saja menyetujui/menolak, tampilan pemohon ikut berubah
    // sendiri (daftar & tabel tanda tangan di detail) tanpa perlu refresh.
    LIVE_MS: 10000,
    _liveTimer: null,
    _liveBusy: false,
    _liveSig: '',
    _liveStart() {
        if (!this._liveBound) {
            this._liveBound = true;
            document.addEventListener('visibilitychange', () => { if (!document.hidden) this._liveTick(); });
        }
        if (!this._liveTimer) this._liveTimer = setInterval(() => this._liveTick(), this.LIVE_MS);
    },
    _liveStop() { if (this._liveTimer) { clearInterval(this._liveTimer); this._liveTimer = null; } },
    async _liveTick() {
        if (document.hidden || this._liveBusy) return;
        if (!document.getElementById('pb-root')) { this._liveStop(); return; }
        if (typeof router !== 'undefined' && router.currentPage !== 'permintaan-barang') { this._liveStop(); return; }
        this._liveBusy = true;
        try {
            const ov = document.getElementById('pb-overlay');
            if (ov) {
                // Detail terbuka: segarkan hanya bila statusnya berubah & tidak sedang mengisi paraf/catatan.
                if (!this.detail || this._sig) return;
                const did = this.detail.id;
                const res = await api.getDetailPermintaanBarang(did);
                if (!res || !res.success || !document.getElementById('pb-overlay')) return;
                // Modal sudah ganti ke permintaan lain selama menunggu jawaban -> abaikan jawaban lama.
                if (!this.detail || String(this.detail.id) !== String(did) || String(res.data.id) !== String(did)) return;
                const sig = JSON.stringify([res.data.status, res.data.steps, res.data.items]) + Object.keys(res.ttd || {}).join();
                const lama = JSON.stringify([this.detail.status, this.detail.steps, this.detail.items]) + Object.keys(this.detailTtd || {}).join();
                if (sig !== lama && !this._sig) {
                    this.detail = res.data;
                    this.detailTtd = res.ttd || {};
                    this._renderDetail();
                }
            } else if (this.tab !== 'baru') {
                const l = await api.getPermintaanBarangList();
                if (!l || !l.success || document.getElementById('pb-overlay') || this.tab === 'baru') return;
                const sig = JSON.stringify(l.data);
                if (sig !== JSON.stringify(this.list)) {
                    this.list = l.data;
                    this.render();
                    if (window.notifications && notifications.refreshPermintaanBarang) notifications.refreshPermintaanBarang(l.data);
                }
            }
        } catch (e) { /* diam-diam: coba lagi di putaran berikutnya */ }
        finally { this._liveBusy = false; }
    },

    async openDetail(id) {
        this._closeDetail();
        // [BUGFIX 14 Des 2026] Tiap pembukaan detail punya token sendiri; jawaban permintaan LAMA
        // (mis. 33 yang telat datang / segar-otomatis) tidak boleh menimpa modal permintaan BARU (34).
        const tok = this._detailTok = (this._detailTok || 0) + 1;
        this.detail = null;
        this.detailTtd = {};
        const ov = document.createElement('div');
        ov.id = 'pb-overlay';
        ov.className = 'pb-overlay';
        ov.innerHTML = '<div class="pb-modal"><div class="pb-empty"><i class="fas fa-spinner fa-spin"></i><p>Memuat...</p></div></div>';
        ov.addEventListener('click', e => { if (e.target === ov) this._closeDetail(); });
        document.body.appendChild(ov);
        try {
            const res = await api.getDetailPermintaanBarang(id);
            if (tok !== this._detailTok || !document.getElementById('pb-overlay')) return;
            if (!res || !res.success) throw new Error((res && res.error) || 'Gagal memuat detail');
            if (String(res.data && res.data.id) !== String(id)) throw new Error('Data yang diterima tidak sesuai dengan permintaan yang dibuka. Silakan coba lagi.');
            this.detail = res.data;
            this.detailTtd = res.ttd || {};
            this._renderDetail();
        } catch (e) {
            if (tok !== this._detailTok) return;
            toast.error(e.message || 'Gagal memuat detail');
            this._closeDetail();
        }
    },

    _closeDetail() {
        this._detailTok = (this._detailTok || 0) + 1;
        this._rwDetailSel = '';
        const ov = document.getElementById('pb-overlay');
        if (ov) ov.remove();
        this._sig = null;
    },

    _stepTable(p) {
        const th = ['Pemohon'].concat(p.steps.map(s => s.jabatan)).map(h => `<th>${this._e(h)}</th>`).join('');
        const imgP = this.detailTtd.pemohon;
        const sign = [imgP ? `<td><img src="data:image/png;base64,${imgP}" alt="TTD"></td>` : `<td class="pb-ok">✔</td>`].concat(p.steps.map(s => {
            const img = this.detailTtd[s.key];
            if (s.tipe === 'asmen_anggaran' && s.status === 'Disetujui') return '<td class="pb-ok">✔</td>';
            return img ? `<td><img src="data:image/png;base64,${img}" alt="TTD"></td>` : '<td class="pb-blank">(.........)</td>';
        })).join('');
        const nama = [`<td>${this._e(p.pemohonNama)}</td>`].concat(p.steps.map(s => {
            const cls = s.status === 'Disetujui' ? 'ok' : (s.status === 'Ditolak' ? 'no' : 'wait');
            const ic = s.status === 'Disetujui' ? '✅' : (s.status === 'Ditolak' ? '❌' : '⏳');
            return `<td class="pb-st-${cls}">${ic} ${this._e(s.tipe === 'asmen_anggaran' && s.status === 'Disetujui' ? 'Diteruskan' : s.status)}${s.nama ? `<small>${this._e(s.nama)}</small>` : ''}${s.tanggal ? `<small>${this._e(s.tanggal)}</small>` : ''}${(s.status === 'Disetujui' && s.catatan) ? `<small class="pb-step-note" style="display:block;margin-top:4px;padding:3px 6px;border-radius:6px;background:#f1f5f9;color:#475569;font-style:italic;font-weight:500;white-space:normal;text-transform:none;">Catatan: ${this._e(s.catatan)}</small>` : ''}</td>`;
        })).join('');
        return `<div class="pb-scroll"><table class="pb-table pb-steps"><thead><tr>${th}</tr></thead><tbody><tr>${sign}</tr><tr>${nama}</tr></tbody></table></div>`;
    },

    _renderDetail() {
        const ov = document.getElementById('pb-overlay');
        if (!ov) return;
        const p = this.detail;
        const items = p.items.map((it, i) => `<tr><td>${i + 1}</td><td>${this._e(it.nama)}${it.spesifikasi ? `<small>${this._e(it.spesifikasi)}</small>` : ''}${this._fotoIds(it).length ? `<small>${this._fotoIds(it).map((x, k, arr) => `<a href="#" class="pb-foto-link" onclick="permintaanBarang.lihatFotoDetail(${i}, ${k});return false;"><i class="fas fa-image"></i> foto${arr.length > 1 ? ' ' + (k + 1) : ''}</a>`).join(' &nbsp; ')}</small>` : ''}</td>
            <td class="c">${this._e(it.jumlah)}</td><td class="c">${this._e(it.satuan)}</td><td>${this._e(it.keterangan || '')}</td></tr>`).join('');
        const catatan = p.status === 'Ditolak' && p.catatan
            ? `<div class="pb-alert pb-alert-err"><i class="fas fa-circle-xmark"></i> Alasan penolakan: ${this._e(p.catatan)}</div>` : '';
        const rwy = (p.riwayatPenolakan || []).length
            ? `<div class="pb-alert"><i class="fas fa-clock-rotate-left"></i> <span><b>Riwayat penolakan sebelumnya:</b><br>${p.riwayatPenolakan.map(x => `${this._e(x.tanggal)} - ${this._e(x.jabatan)}${x.oleh ? ' (' + this._e(x.oleh) + ')' : ''}: ${this._e(x.catatan || '-')}`).join('<br>')}</span></div>` : '';
        const aksi = p.bisaApprove ? this._approvePanel(p) : '';
        const revisi = p.bisaRevisi ? `<button class="pb-btn pb-btn-primary" onclick="permintaanBarang.perbaiki('${this._e(p.id)}')"><i class="fas fa-pen"></i> Perbaiki &amp; Ajukan Ulang</button>` : '';
        const hapus = p.bisaHapus ? `<button class="pb-btn pb-btn-danger" onclick="permintaanBarang.hapus('${this._e(p.id)}')"><i class="fas fa-trash"></i> Hapus</button>` : '';
        ov.innerHTML = `<div class="pb-modal">
            <div class="pb-modal-head"><div><b>${this._e(p.nomor)}</b><small>${this._e(this._tglIndo(p.tanggal))}</small></div>
                ${this._statusChip(p.status)}
                <button class="pb-icon-btn" onclick="permintaanBarang._closeDetail()" title="Tutup"><i class="fas fa-xmark"></i></button></div>
            <div class="pb-modal-body">
                <div class="pb-kv"><span>Pemohon</span><b>${this._e(p.pemohonNama)}</b>
                    <span>Jabatan</span><b>${this._e(p.pemohonJabatan || '-')}</b>
                    <span>Bagian</span><b>${this._e([p.bagian, p.subBidang, p.wilayah].filter(Boolean).join(' / ') || '-')}</b></div>
                <h4 class="pb-h4">Daftar Barang</h4>
                <div class="pb-scroll"><table class="pb-table"><thead><tr><th>No</th><th>Nama Barang</th><th>Jumlah</th><th>Satuan</th><th>Keterangan</th></tr></thead><tbody>${items}</tbody></table></div>
                <div id="pb-rw-detail">${this._riwayatDetailHtml(p)}</div>
                <h4 class="pb-h4">Keperluan</h4>
                <div class="pb-box">${this._e(p.keperluan).replace(/\n/g, '<br>')}</div>
                ${catatan}
                ${rwy}
                <h4 class="pb-h4">Persetujuan</h4>
                ${this._stepTable(p)}
                ${aksi}
                ${this._delegasiPanel(p)}
            </div>
            <div class="pb-modal-foot">${hapus}${revisi}<button class="pb-btn pb-btn-primary" onclick="permintaanBarang.cetak()"><i class="fas fa-print"></i> Cetak Form</button></div>
        </div>`;
        if (p.bisaApprove) { this._initSignature(); this._cekSetuju(); }
    },

    // ── Delegasi pengadaan (Pejabat Pengadaan -> Manajer Umum & Kepegawaian -> Pemohon) ──
    // Alur: Pejabat Pengadaan mencentang barang & boleh MENGURANGI jumlahnya lalu mendelegasikan;
    // Manajer hanya melihat barang yang diteruskan, mencentang yang dibeli & boleh mengurangi jumlahnya,
    // lalu mengirim ke pemohon. Tidak ada yang bisa menambah barang/jumlah di atas permintaan.
    _num(v) { const n = Number(v); return isFinite(n) ? n : 0; },
    _step(max) { return Number.isInteger(this._num(max)) ? '1' : 'any'; },

    _qtyRow(cls, i, it, max, checked, val, hint) {
        const sat = this._e(it.satuan);
        return `<div class="pb-deleg-item pb-qty-row">
            <label class="pb-qty-name"><input type="checkbox" class="${cls}" data-i="${i}" ${checked ? 'checked' : ''} onchange="permintaanBarang._toggleQty(this)">
                <span><b>${this._e(it.nama)}</b> <small>diminta ${this._e(it.jumlah)} ${sat}${it.spesifikasi ? ' &middot; ' + this._e(it.spesifikasi) : ''}</small>${hint ? `<small class="pb-qty-hint">${hint}</small>` : ''}</span></label>
            <div class="pb-qty-box"><input type="number" class="${cls}-qty" data-i="${i}" min="${this._step(max) === '1' ? 1 : 0}" max="${this._e(max)}" step="${this._step(max)}" value="${this._e(val)}" ${checked ? '' : 'disabled'} onchange="permintaanBarang._clampQty(this)" inputmode="decimal">
                <span>/ ${this._e(max)} ${sat}</span></div></div>`;
    },

    _toggleQty(cb) {
        const q = cb.closest('.pb-qty-row').querySelector('input[type=number]');
        q.disabled = !cb.checked;
        if (cb.checked && !(this._num(q.value) > 0)) q.value = q.max;
    },

    _clampQty(q) {
        const max = this._num(q.max); let v = this._num(q.value);
        if (v > max) { v = max; toast.error(`Jumlah tidak boleh lebih dari ${max} (tidak bisa menambah).`); }
        if (v <= 0) v = this._step(max) === '1' ? 1 : max;
        q.value = v;
    },

    // Nilai jumlah per barang dari panel (0 = tidak dicentang).
    _bacaQty(cls, n) {
        const arr = new Array(n).fill(0);
        document.querySelectorAll(`#pb-overlay .${cls}`).forEach(cb => {
            const i = parseInt(cb.dataset.i, 10);
            if (!cb.checked) return;
            const q = document.querySelector(`#pb-overlay .${cls}-qty[data-i="${i}"]`);
            arr[i] = Math.min(this._num(q && q.value), this._num(q && q.max));
        });
        return arr;
    },

    // Panel untuk Pejabat Pengadaan: pilih barang yang diteruskan ke Manajer.
    _delegasiFormPP(p) {
        const rows = p.items.map((it, i) => this._qtyRow('pb-kirim', i, it, it.jumlah, true, it.jumlah)).join('');
        return `<div class="pb-approve pb-deleg"><h4 class="pb-h4"><i class="fas fa-cart-shopping"></i> Pengadaan Barang</h4>
            <p class="pb-note">Centang barang yang akan didelegasikan ke Manajer Umum dan Kepegawaian. Jumlah boleh dikurangi, tetapi tidak bisa ditambah dari yang diminta.</p>
            <div class="pb-deleg-list">${rows}</div>
            <div class="pb-actions"><button type="button" class="pb-btn pb-btn-ok" id="pb-btn-delegasi" onclick="permintaanBarang.delegasi('${this._e(p.id)}')"><i class="fas fa-share-nodes"></i> Delegasi ke Manajer</button></div></div>`;
    },

    _delegasiPanel(p) {
        const d = p.delegasi;
        if (!d) return p.bisaDelegasi ? this._delegasiFormPP(p) : '';
        const diproses = !!d.tglProses;
        const label = { Menunggu: 'Menunggu dibelikan', Sebagian: 'Sebagian sudah dibelikan', Selesai: 'Semua sudah dibelikan' }[d.status] || d.status;
        const head = `<h4 class="pb-h4"><i class="fas fa-cart-shopping"></i> Pengadaan Barang</h4>
            <div class="pb-note">Didelegasikan oleh ${this._e(d.olehNama)} (${this._e(this._tglIndo(d.tanggal))}) kepada ${this._e(d.mgrNama)}. Status: <b>${this._e(label)}</b>${d.diprosesOleh ? ` &middot; diperbarui ${this._e(d.diprosesOleh)} (${this._e(this._tglIndo(d.tglProses))})` : ''}</div>`;
        const kirim = d.kirim || [];
        if (p.bisaProsesPengadaan) {
            const rows = p.items.map((it, i) => {
                const k = this._num(kirim[i]);
                if (!(k > 0)) return '';
                const sudah = this._num((d.jml || [])[i]);
                return this._qtyRow('pb-beli', i, it, k, sudah > 0, sudah > 0 ? sudah : k, `diteruskan ${this._e(k)} ${this._e(it.satuan)}`);
            }).join('');
            const tidak = p.items.filter((it, i) => !(this._num(kirim[i]) > 0)).map(it => this._e(it.nama));
            return `<div class="pb-approve pb-deleg">${head}
                <p class="pb-note">Centang barang yang sudah dibeli dan sesuaikan jumlahnya jika kurang (tidak bisa melebihi jumlah yang diteruskan). Jika ada yang belum dibeli atau dikurangi (mis. stok di toko habis), isi catatannya. Pemohon akan menerima notifikasi dan bisa melihat daftar ini.</p>
                <div class="pb-deleg-list">${rows}</div>
                ${tidak.length ? `<p class="pb-note"><i class="fas fa-ban"></i> Tidak didelegasikan Pejabat Pengadaan: ${tidak.join(', ')}</p>` : ''}
                <label class="pb-lbl">Catatan Manajer <small>(wajib jika ada barang yang belum dibeli / dikurangi)</small></label>
                <textarea id="pb-catatan-pengadaan" rows="2" placeholder="mis. Printer habis stok di toko, menunggu restock">${this._e(d.catatan || '')}</textarea>
                <div class="pb-actions"><button type="button" class="pb-btn pb-btn-ok" id="pb-btn-pengadaan" onclick="permintaanBarang.simpanPengadaan()"><i class="fas fa-paper-plane"></i> Kirim ke Pemohon</button></div></div>`;
        }
        const rows = p.items.map((it, i) => {
            const J = this._num(it.jumlah), k = this._num(kirim[i]), m = this._num((d.jml || [])[i]);
            const sat = this._e(it.satuan);
            let cls, ic, teks;
            if (!diproses) {
                if (k > 0) { cls = 'wait'; ic = 'fa-hourglass-half'; teks = `Menunggu dibelikan${k < J ? ` (${this._e(k)} dari ${this._e(J)})` : ''}`; }
                else { cls = 'no'; ic = 'fa-ban'; teks = 'Tidak didelegasikan'; }
            } else if (m >= J) { cls = 'ok'; ic = 'fa-circle-check'; teks = 'Sudah dibelikan'; }
            else if (m > 0) { cls = 'part'; ic = 'fa-circle-half-stroke'; teks = `Dibelikan ${this._e(m)} dari ${this._e(J)}`; }
            else { cls = 'wait'; ic = 'fa-hourglass-half'; teks = 'Belum dibeli'; }
            // Pemohon: jumlah tidak sesuai -> boleh mencentang "Setuju dengan syarat" (hanya informasi).
            let syarat = '';
            if (diproses && m < J) {
                if (p.bisaSetujuSyarat) {
                    syarat = `<label class="pb-syarat"><input type="checkbox" class="pb-syarat-ck" data-i="${i}" ${(d.setuju || [])[i] ? 'checked' : ''} onchange="permintaanBarang.simpanSyarat()"> Setuju dengan syarat</label>`;
                } else if ((d.setuju || [])[i]) {
                    syarat = `<span class="pb-syarat-on"><i class="fas fa-check"></i> Pemohon setuju dengan syarat</span>`;
                }
            }
            return `<div class="pb-deleg-row ${cls}"><i class="fas ${ic}"></i>
                <span><b>${this._e(it.nama)}</b> <small>diminta ${this._e(J)} ${sat}</small>${syarat}</span>
                <em>${teks}</em></div>`;
        }).join('');
        return `<div class="pb-deleg">${head}<div class="pb-deleg-list">${rows}</div>
            ${d.catatan ? `<div class="pb-alert"><i class="fas fa-comment-dots"></i> <span><b>Catatan Manajer:</b> ${this._e(d.catatan)}</span></div>` : ''}</div>`;
    },

    async delegasi(id) {
        const p = this.detail;
        if (!p || String(p.id) !== String(id)) return;
        const kirim = this._bacaQty('pb-kirim', p.items.length);
        if (!kirim.some(x => x > 0)) { toast.error('Pilih minimal 1 barang yang akan didelegasikan.'); return; }
        if (!await this._confirm({ judul: 'Delegasi Pengadaan', pesan: 'Delegasikan pembelian barang yang dicentang kepada Manajer Umum dan Kepegawaian? Beliau akan memeriksa, membeli, dan melaporkan barang yang sudah dibelikan kepada pemohon.', ok: 'Ya, Delegasikan', icon: 'fa-share-nodes' })) return;
        if (this._busyDeleg) return;
        this._busyDeleg = true;
        this._loading('load', 'Mendelegasikan ke Manajer...');
        try {
            const tunggu = new Promise(r => setTimeout(r, 600));
            const res = await api.delegasiPermintaanBarang(id, kirim);
            await tunggu;
            if (!res || !res.success) throw new Error((res && res.error) || 'Gagal mendelegasikan');
            toast.success(res.message || 'Berhasil didelegasikan');
            this._closeDetail();
            await this.init();
        } catch (e) {
            toast.error(e.message || 'Gagal mendelegasikan');
        } finally {
            this._busyDeleg = false;
            this._loading(null);
        }
    },

    async simpanPengadaan() {
        if (this._busyPengadaan) return;
        const p = this.detail;
        const d = p.delegasi || {};
        const kirim = d.kirim || [];
        const jml = this._bacaQty('pb-beli', p.items.length);
        const catatan = ((document.getElementById('pb-catatan-pengadaan') || {}).value || '').trim();
        const kurang = p.items.some((it, i) => this._num(kirim[i]) > 0 && jml[i] < this._num(kirim[i]));
        if (kurang && !catatan) { toast.error('Ada barang yang belum dibeli / jumlahnya dikurangi - isi catatan alasannya (mis. stok toko habis).'); return; }
        const btn = document.getElementById('pb-btn-pengadaan');
        this._busyPengadaan = true;
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Mengirim...'; }
        this._loading('load', 'Mengirim ke pemohon...');
        try {
            // Minimal tampil sebentar supaya terasa ada proses (tidak berkedip).
            const tunggu = new Promise(r => setTimeout(r, 700));
            const res = await api.prosesPengadaanPermintaanBarang({ id: p.id, jml, catatan });
            await tunggu;
            if (!res || !res.success) throw new Error((res && res.error) || 'Gagal menyimpan');
            toast.success(res.message || 'Terkirim ke pemohon');
            this._closeDetail();
            await this.init();
        } catch (e) {
            toast.error(e.message || 'Gagal menyimpan');
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-paper-plane"></i> Kirim ke Pemohon'; }
        } finally {
            this._busyPengadaan = false;
            this._loading(null);
        }
    },

    // Pemohon: centang "Setuju dengan syarat" - hanya disimpan sebagai informasi, tanpa notifikasi.
    async simpanSyarat() {
        const p = this.detail;
        if (!p || !p.delegasi) return;
        const setuju = p.items.map(() => false);
        document.querySelectorAll('#pb-overlay .pb-syarat-ck').forEach(cb => { setuju[parseInt(cb.dataset.i, 10)] = cb.checked; });
        const cks = document.querySelectorAll('#pb-overlay .pb-syarat-ck');
        cks.forEach(c => { c.disabled = true; });
        try {
            const res = await api.setujuSyaratPermintaanBarang({ id: p.id, setuju });
            if (!res || !res.success) throw new Error((res && res.error) || 'Gagal menyimpan');
            p.delegasi.setuju = setuju;
        } catch (e) {
            toast.error(e.message || 'Gagal menyimpan');
            cks.forEach(c => { c.checked = !c.checked; });
        } finally {
            cks.forEach(c => { c.disabled = false; });
        }
    },

    _approvePanel(p) {
        if (p.langkahAktif === 'asmen_anggaran') {
            return `<div class="pb-approve"><h4 class="pb-h4"><i class="fas fa-share"></i> Giliran Anda</h4>
            <label class="pb-lbl">Catatan <small>(opsional)</small></label>
            <textarea id="pb-catatan" rows="2" placeholder="Catatan untuk pemohon dan pejabat berikutnya..."></textarea>
            <div class="pb-actions">
                <button type="button" class="pb-btn pb-btn-ok" id="pb-btn-setuju" onclick="permintaanBarang.putuskan('Disetujui')"><i class="fas fa-arrow-right"></i> Lanjutkan</button>
            </div></div>`;
        }
        let pilih = '';
        if (p.langkahAktif === 'direktur') {
            const opts = this.ctx.pengadaanList.map(x => `<option value="${this._e(x.id)}">${this._e(x.nama)}${x.jabatan ? ' - ' + this._e(x.jabatan) : ''}</option>`).join('');
            pilih = `<label class="pb-lbl">Tunjuk Pejabat Pengadaan <span class="pb-req">Wajib</span></label>
                <select id="pb-pengadaan" onchange="permintaanBarang._cekSetuju()"><option value="">-- Pilih Pejabat Pengadaan --</option>${opts}</select>
                <div id="pb-pengadaan-badge" class="pb-badge-warn"><i class="fas fa-triangle-exclamation"></i> ${this.ctx.pengadaanList.length
                    ? 'Tunjuk Pejabat Pengadaan terlebih dahulu, baru tombol Setujui bisa digunakan.'
                    : 'Belum ada karyawan bertanda Pejabat Pengadaan (Edit Karyawan &gt; Kekaryawanan). Hubungi Admin.'}</div>`;
        }
        return `<div class="pb-approve"><h4 class="pb-h4"><i class="fas fa-stamp"></i> Giliran Anda</h4>
            ${pilih}
            <label class="pb-lbl">Catatan <small>(wajib diisi jika menolak)</small></label>
            <textarea id="pb-catatan" rows="2" placeholder="Catatan atau alasan..."></textarea>
            <label class="pb-lbl">Tanda Tangan <small>(wajib jika menyetujui)</small></label>
            <div class="pb-sig-wrap"><canvas id="pb-sig"></canvas></div>
            <button type="button" class="pb-btn pb-btn-sm" onclick="permintaanBarang._clearSignature()"><i class="fas fa-eraser"></i> Hapus tanda tangan</button>
            <div class="pb-actions">
                <button type="button" class="pb-btn pb-btn-ok" id="pb-btn-setuju" onclick="permintaanBarang.putuskan('Disetujui')"><i class="fas fa-check"></i> Setujui</button>
                <button type="button" class="pb-btn pb-btn-danger" id="pb-btn-tolak" onclick="permintaanBarang.putuskan('Ditolak')"><i class="fas fa-xmark"></i> Tolak</button>
            </div></div>`;
    },

    /** Direktur: tombol Setujui terkunci sampai Pejabat Pengadaan dipilih. */
    _cekSetuju() {
        const sel = document.getElementById('pb-pengadaan');
        const btn = document.getElementById('pb-btn-setuju');
        if (!sel || !btn) return;
        const ok = !!sel.value;
        btn.disabled = !ok;
        const badge = document.getElementById('pb-pengadaan-badge');
        if (badge) badge.style.display = ok ? 'none' : 'flex';
    },

    // ── Tanda tangan (canvas) ──────────────────────────────
    _initSignature(canvasId, slot) {
        const cv = document.getElementById(canvasId || 'pb-sig');
        if (!cv) return;
        const w = cv.parentElement.clientWidth || 320;
        const h = 150;
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
        const st = { drawing: false, dirty: false, last: null };
        this[slot || '_sig'] = { cv, ctx, st };
        const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * (cv.width / r.width), y: (e.clientY - r.top) * (cv.height / r.height) }; };
        cv.addEventListener('pointerdown', e => { e.preventDefault(); cv.setPointerCapture(e.pointerId); st.drawing = true; st.last = pos(e); ctx.beginPath(); ctx.arc(st.last.x, st.last.y, 1, 0, 6.3); ctx.fill(); st.dirty = true; });
        cv.addEventListener('pointermove', e => { if (!st.drawing) return; e.preventDefault(); const p = pos(e); ctx.beginPath(); ctx.moveTo(st.last.x, st.last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); st.last = p; });
        const end = () => { st.drawing = false; };
        cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    },

    _clearSignature(slot) {
        const sg = this[slot || '_sig'];
        if (!sg) return;
        const { cv, ctx, st } = sg;
        ctx.clearRect(0, 0, cv.width, cv.height);
        st.dirty = false;
    },

    /** PNG transparan, diperkecil (lebar maks 360px) supaya ringan disimpan. */
    _exportSignature(slot) {
        const sg = this[slot || '_sig'];
        if (!sg || !sg.st.dirty) return '';
        const { cv } = sg;
        const scale = Math.min(1, 360 / cv.width);
        const out = document.createElement('canvas');
        out.width = Math.round(cv.width * scale); out.height = Math.round(cv.height * scale);
        out.getContext('2d').drawImage(cv, 0, 0, out.width, out.height);
        return out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
    },

    async putuskan(keputusan) {
        const p = this.detail;
        const catatan = (document.getElementById('pb-catatan').value || '').trim();
        let ttd = '';
        if (keputusan === 'Disetujui') {
            const selP = document.getElementById('pb-pengadaan');
            if (selP && !selP.value) { toast.error('Tunjuk Pejabat Pengadaan terlebih dahulu.'); return; }
            ttd = p.langkahAktif === 'asmen_anggaran' ? '' : this._exportSignature();
            if (!ttd && p.langkahAktif !== 'asmen_anggaran') { toast.error('Tanda tangan wajib diisi sebelum menyetujui.'); return; }
        } else {
            if (!catatan) { toast.error('Isi alasan penolakan pada kolom catatan.'); return; }
            if (!await this._confirm({ judul: 'Tolak Permintaan', pesan: 'Tolak permintaan ini? Pemohon akan diberi tahu alasan penolakan Anda.', ok: 'Ya, Tolak', icon: 'fa-circle-xmark' })) return;
        }
        const b1 = document.getElementById('pb-btn-setuju'), b2 = document.getElementById('pb-btn-tolak');
        [b1, b2].forEach(b => { if (b) b.disabled = true; });
        // Loading proses: tombol berubah jadi spinner + layar loading (mencegah klik ganda)
        const _lblAktif = keputusan === 'Disetujui' ? b1 : b2;
        const _lblAsal = _lblAktif ? _lblAktif.innerHTML : '';
        if (_lblAktif) _lblAktif.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + (keputusan === 'Disetujui' ? 'Memproses persetujuan...' : 'Memproses penolakan...');
        this._loading('load', keputusan === 'Disetujui' ? 'Menyimpan persetujuan...' : 'Menyimpan penolakan...');
        try {
            const sel = document.getElementById('pb-pengadaan');
            const res = await api.approvePermintaanBarang({
                id: p.id, keputusan, catatan, ttd, pengadaanDitunjuk: sel ? sel.value : ''
            });
            if (!res || !res.success) throw new Error((res && res.error) || 'Gagal memproses');
            toast.success(res.message || 'Berhasil');
            this._closeDetail();
            await this.init();
            this._loading(null);
        } catch (e) {
            this._loading(null);
            toast.error(e.message || 'Gagal memproses');
            if (_lblAktif) _lblAktif.innerHTML = _lblAsal;
            [b1, b2].forEach(b => { if (b) b.disabled = false; });
        }
    },

    /** Buka form dalam mode perbaikan untuk permintaan yang ditolak (nomor tetap). */
    /** Layar loading kecil di tengah layar (mode: 'load' | null = tutup). */
    _loading(mode, text) {
        let el = document.getElementById('pb-loading');
        if (!mode) {
            if (el) { el.classList.add('out'); setTimeout(() => el.remove(), 220); }
            return;
        }
        if (!el) { el = document.createElement('div'); el.id = 'pb-loading'; document.body.appendChild(el); }
        el.className = 'pb-loading';
        el.innerHTML = `<div class="pb-loading-box"><span class="pb-spin"></span><p>${this._e(text || 'Memproses...')}</p></div>`;
    },

    async perbaiki(id) {
        if (this._perbaikiBusy) return;
        let p = (this.list.saya || []).filter(x => x.id === String(id))[0];
        if (!p || p.status !== 'Ditolak') { toast.error('Hanya permintaan yang ditolak yang bisa diperbaiki.'); return; }
        this._perbaikiBusy = true;
        this._loading('load', 'Menyiapkan form perbaikan...');
        try {
            // Minimal tampil sebentar supaya terasa ada proses (tidak berkedip).
            const tunggu = new Promise(r => setTimeout(r, 600));
            if (!p.subBidang && !p.wilayah) {
                // daftar ringkas tidak memuat sub bidang/wilayah - ambil dari detail
                try {
                    const r = await api.getDetailPermintaanBarang(id);
                    if (r && r.success) p = { ...p, subBidang: r.data.subBidang, wilayah: r.data.wilayah, catatan: r.data.catatan };
                } catch (e) { /* lanjut dengan data ringkas */ }
            }
            await tunggu;
            this._closeDetail();
            this.editing = { ...p, subBidang: p.subBidang || '', wilayah: p.wilayah || '', items: p.items || [] };
            this.tab = 'baru';
            this.render();
            this._initForm();
            const root = this._root && this._root();
            if (root) { root.classList.remove('pb-enter'); void root.offsetWidth; root.classList.add('pb-enter'); }
            const pc = document.querySelector('.page-content');
            if (pc) pc.scrollTop = 0;
        } finally {
            this._perbaikiBusy = false;
            this._loading(null);
        }
    },

    /** Modal konfirmasi (pengganti confirm() bawaan browser). Mengembalikan Promise<boolean>. */
    _confirm({ judul, pesan, ok, icon }) {
        return new Promise(resolve => {
            const old = document.getElementById('pb-confirm');
            if (old) old.remove();
            const ov = document.createElement('div');
            ov.id = 'pb-confirm';
            ov.className = 'pb-overlay pb-overlay-top';
            ov.innerHTML = `<div class="pb-modal pb-confirm">
                <div class="pb-confirm-ic"><i class="fas ${this._e(icon || 'fa-circle-question')}"></i></div>
                <h3>${this._e(judul)}</h3><p>${this._e(pesan)}</p>
                <div class="pb-confirm-act">
                    <button type="button" class="pb-btn" data-r="0">Batal</button>
                    <button type="button" class="pb-btn pb-btn-danger-fill" data-r="1">${this._e(ok || 'Ya')}</button>
                </div></div>`;
            const done = v => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
            const onKey = e => { if (e.key === 'Escape') done(false); };
            ov.addEventListener('click', e => {
                if (e.target === ov) return done(false);
                const b = e.target.closest('button[data-r]');
                if (b) done(b.dataset.r === '1');
            });
            document.addEventListener('keydown', onKey);
            document.body.appendChild(ov);
            const first = ov.querySelector('button[data-r="0"]');
            if (first) first.focus();
        });
    },

    async hapus(id) {
        if (!await this._confirm({ judul: 'Hapus Permintaan', pesan: 'Hapus permintaan ini? Tindakan ini tidak bisa dibatalkan.', ok: 'Ya, Hapus', icon: 'fa-trash' })) return;
        try {
            const res = await api.hapusPermintaanBarang(id);
            if (!res || !res.success) throw new Error((res && res.error) || 'Gagal menghapus');
            toast.success(res.message || 'Terhapus');
            this._closeDetail();
            await this.init();
        } catch (e) {
            toast.error(e.message || 'Gagal menghapus');
        }
    },

    // ── Cetak ──────────────────────────────────────────────
    cetak() {
        const p = this.detail;
        if (!p) return;
        const e = s => this._e(s);
        const kop = new URL('assets/kop-surat.jpeg', location.href).href;

        const items = p.items.map((it, i) => `<tr>
            <td class="c">${i + 1}</td><td>${e(it.nama)}</td><td>${e(it.spesifikasi || '')}</td>
            <td class="c">${e(it.jumlah)}</td><td class="c">${e(it.satuan)}</td><td>${e(it.keterangan || '')}</td></tr>`).join('');

        const baris = [{ jabatan: 'Pemohon,<br>' + e(p.pemohonJabatan || ''), nama: e(p.pemohonNama), img: this.detailTtd.pemohon ? `<img src="data:image/png;base64,${this.detailTtd.pemohon}">` : '', tgl: e(p.tanggal) }]
            .concat(p.steps.filter(s => s.tipe !== 'asmen_anggaran').map(s => {
                const img = this.detailTtd[s.key];
                let nama = e(s.nama);
                let jab = e(s.jabatan);
                if (s.tipe === 'asmen' || s.tipe === 'manajer_bidang') jab = 'Atasan Langsung,<br>' + jab;
                if (s.tipe === 'direktur') jab = 'Menyetujui: Direktur';
                if (s.tipe === 'pengadaan') {
                    jab = 'Pejabat Pelaksana<br>Pengadaan yang ditunjuk';
                    // Semua Pejabat Pengadaan ditampilkan; yang dicentang = yang DITUNJUK Direktur
                    // (langsung tercentang begitu Direktur menyetujui, tidak menunggu ACC pejabatnya).
                    const selesai = s.status === 'Disetujui';
                    const ditunjuk = String(p.pengadaanDitunjuk || (selesai ? s.userId : '') || '');
                    const daftar = (this.ctx.pengadaanList || []).map(x => ({ id: String(x.id), nama: x.nama }));
                    if (ditunjuk && !daftar.some(x => x.id === ditunjuk)) daftar.push({ id: ditunjuk, nama: (selesai ? s.nama : p.pengadaanNama) || s.nama });
                    nama = daftar.length ? daftar.map(x => {
                        const ok = ditunjuk && x.id === ditunjuk;
                        return `<div style="margin-bottom:6px">${ok ? '<span style="color:#16a34a;font-weight:700;margin-right:4px">&#10003;</span>' : '<span style="color:#6b7280;margin-right:4px">&#9675;</span>'}${e(x.nama)}</div>`;
                    }).join('') : '<span style="color:#666">(.....................)</span>';
                }
                return { jabatan: jab, nama: nama, img: img ? `<img src="data:image/png;base64,${img}">` : '', tgl: e(s.status === 'Disetujui' ? s.tanggal : '') };
            }));
        const rows = baris.map(b => `<tr><td>${b.jabatan}</td><td>${b.nama}</td><td class="ttd">${b.img}</td><td class="c">${b.tgl}</td></tr>`).join('');

        const w = window.open('', '_blank');
        if (!w) { toast.error('Popup diblokir browser. Izinkan popup untuk mencetak.'); return; }
        w.document.open();
        w.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Form Permintaan - ${e(p.nomor)}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:Arial,sans-serif;font-size:11.5pt;padding:20px;color:#000}
.kop{width:100%;display:block;margin-bottom:8px}
h1{text-align:center;font-size:14pt;text-transform:uppercase;margin-bottom:4px}
.nomor{text-align:center;margin-bottom:16px}
.sec{font-weight:bold;margin:10px 0 6px}
.info{width:100%;border-collapse:collapse;margin-bottom:12px}
.info td{padding:2px 4px;vertical-align:top}.info td:first-child{width:170px}.info td:nth-child(2){width:10px}
table.t{width:100%;border-collapse:collapse;margin-bottom:14px;font-size:11pt}
table.t th,table.t td{border:1px solid #000;padding:5px 8px;vertical-align:top}
table.t th{background:#f0f0f0;text-align:center}
.c{text-align:center}
.box{border:1px solid #000;min-height:70px;padding:8px;margin-bottom:14px}
.ttd{height:58px;text-align:center;vertical-align:middle}.ttd img{max-height:52px;max-width:130px}
.bar{position:fixed;top:0;left:0;right:0;display:flex;gap:10px;justify-content:flex-end;padding:10px 20px;background:#fff;border-bottom:1px solid #ddd}
.bar button{padding:8px 18px;border:0;border-radius:8px;color:#fff;font-weight:600;cursor:pointer}
@media print{.bar,.sp{display:none!important}body{padding:8px 16px;font-size:10.5pt}tr{page-break-inside:avoid}}
</style></head><body>
<div class="bar"><button style="background:#6b7280" onclick="window.close()">Tutup</button><button style="background:#0d6efd" onclick="window.print()">Cetak</button></div>
<div class="sp" style="height:50px"></div>
<img class="kop" src="${kop}" alt="Kop">
<h1>Permintaan Pesanan Barang</h1>
<div class="nomor">Nomor : ${e(p.nomor)}</div>
<p class="sec">I.&nbsp;&nbsp;IDENTITAS PEMOHON</p>
<table class="info">
<tr><td>Nama Pemohon</td><td>:</td><td>${e(p.pemohonNama)}</td></tr>
<tr><td>Jabatan</td><td>:</td><td>${e(p.pemohonJabatan || '-')}</td></tr>
<tr><td>Unit/Bagian/Wilayah</td><td>:</td><td>${[p.bagian, p.subBidang, p.wilayah].filter(Boolean).map(e).join(' / ')}</td></tr>
<tr><td>Tanggal Permintaan</td><td>:</td><td>${e(this._tglIndo(p.tanggal))}</td></tr>
</table>
<p class="sec">II.&nbsp;&nbsp;DAFTAR BARANG YANG DIMINTA</p>
<table class="t"><thead><tr><th style="width:5%">No</th><th style="width:28%">Nama Barang</th><th style="width:22%">Spesifikasi/Merek</th><th style="width:10%">Jumlah</th><th style="width:10%">Satuan</th><th>Keterangan</th></tr></thead><tbody>${items}</tbody></table>
<p class="sec">III.&nbsp;&nbsp;ALASAN/URGENSI KEBUTUHAN:</p>
<div class="box">${e(p.keperluan).replace(/\n/g, '<br>')}</div>
<p class="sec">IV.&nbsp;&nbsp;PERSETUJUAN</p>
<table class="t"><thead><tr><th style="width:25%">Jabatan</th><th style="width:32%">Nama</th><th style="width:25%">Tanda Tangan</th><th style="width:18%">Tanggal</th></tr></thead><tbody>${rows}</tbody></table>
<script>window.onload=function(){setTimeout(function(){window.print();},500);};<\/script>
</body></html>`);
        w.document.close();
    }
};

function initPermintaanBarang() { permintaanBarang.init(); }
window.permintaanBarang = permintaanBarang;
window.initPermintaanBarang = initPermintaanBarang;

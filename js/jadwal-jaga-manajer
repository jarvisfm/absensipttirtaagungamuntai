/**
 * Portal Karyawan - Jadwal Jaga Operator untuk MANAJER (BACA SAJA)
 * Backend: Jadwaljagamanajer.gs (action getJadwalJagaManajer)
 *
 * Manajer melihat jadwal jaga per unit operator + pengajuan tukar jadwal unit
 * itu. Tidak ada tombol ubah/simpan. Keputusan setuju/tolak tukar jadwal tetap
 * di halaman Jadwal Jaga > "Perlu Persetujuan" (js/tukar-jadwal.js); dari sini
 * cukup tombol "Buka & proses".
 */
const jadwalJagaManajer = {
    d: null,
    unit: '',
    year: 0,
    month: 0,
    tab: 'jadwal',
    q: '',
    pick: '',
    onlySwap: false,
    err: '',
    _seq: 0,
    _at: 0,
    _timer: null,
    _visBound: false,
    _xlsx: null,

    BULAN: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
    HARI: ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'],

    _e(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },
    _root() { return document.getElementById('jjm-root'); },
    _$(id) { return document.getElementById(id); },
    _name(id) {
        const p = this.d && this.d.people && this.d.people[id];
        return (p && p.nama) ? p.nama : 'Petugas lain';
    },
    _initials(n) {
        const w = String(n || '?').replace(/[^A-Za-z\u00C0-\u024F ]/g, ' ').trim().split(/\s+/).filter(Boolean);
        return ((w[0] || '?')[0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
    },
    _tgl(v) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
        if (!m) return String(v || '-');
        const dt = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
        return `${this.HARI[dt.getDay()]}, ${parseInt(m[3], 10)} ${this.BULAN[parseInt(m[2], 10) - 1].slice(0, 3)} ${m[1]}`;
    },

    // ── Muat data ───────────────────────────────────────────
    init() {
        const root = this._root();
        if (!root) return;
        if (!this.year) {
            const now = new Date();
            this.year = now.getFullYear();
            this.month = now.getMonth() + 1;
        }
        if (!this.d) this.render();
        if (!this.d || (Date.now() - this._at) > 20000) this.load(!!this.d);
        this._startAuto();
    },

    async load(silent) {
        const seq = ++this._seq;
        if (!silent) { this.err = ''; this.render(); }
        let ok = false;
        try {
            const r = await api.request('getJadwalJagaManajer', {
                unit: this.unit, year: this.year, month: this.month, ...api._pbAuth()
            });
            if (!r || !r.success) throw new Error((r && r.error) || 'Gagal memuat jadwal jaga');
            if (seq !== this._seq) return false;
            this.d = r.data;
            this.unit = r.data.unit; this.year = r.data.year; this.month = r.data.month;
            this.err = ''; this._at = Date.now(); ok = true;
        } catch (e) {
            if (seq !== this._seq) return false;
            if (!silent || !this.d) this.err = e.message || 'Gagal memuat jadwal jaga';
        }
        this.render();
        return ok;
    },

    _startAuto() {
        if (this._timer) return;
        const visible = () => { const r = this._root(); return !!r && r.offsetParent !== null && !document.hidden; };
        this._timer = setInterval(() => { if (visible()) this.load(true); }, 120000);
        if (!this._visBound) {
            this._visBound = true;
            document.addEventListener('visibilitychange', () => {
                if (visible() && (Date.now() - this._at) > 20000) this.load(true);
            });
        }
    },

    async manual() {
        const ok = await this.load(true);
        if (typeof toast !== 'undefined') {
            if (ok) toast.success('Jadwal diperbarui');
            else if (this.err) toast.error(this.err);
        }
    },

    setUnit(v) { this.unit = v; this.d = null; this.pick = ''; this.q = ''; this.load(false); },
    setMonth(v) { this.month = parseInt(v, 10); this.d = null; this.pick = ''; this.load(false); },
    setYear(v) { this.year = parseInt(v, 10); this.d = null; this.pick = ''; this.load(false); },
    setTab(t) { this.tab = t; this.render(); },
    setQuery(v) { this.q = String(v || ''); this._paintPeople(); },
    togglePick(id) { this.pick = (this.pick === id) ? '' : id; this._paintPeople(); this._paintDays(); },
    toggleSwap(v) { this.onlySwap = !!v; this._paintDays(); },

    bukaApproval() {
        if (window.tukarJadwal) window.tukarJadwal.tab = 'masuk';
        if (window.router) router.navigate('tukar-jadwal');
    },

    // ── Olah data ───────────────────────────────────────────
    _entries(day) {
        const d = this.d;
        const out = [];
        (d.sessions || []).forEach(c => {
            const ids = (day.sessions && day.sessions[c.key]) || [];
            if (ids.length) out.push({ key: c.key, label: c.label, time: c.time, ids });
        });
        if ((day.petugas || []).length) out.push({ key: '', label: 'Petugas', time: '', ids: day.petugas });
        return out;
    },

    _swapSet() {
        const s = {};
        ((this.d && this.d.swaps) || []).forEach(x => { s[`${x.day}|${x.sess}|${x.id}`] = x; });
        return s;
    },

    _counts() {
        const d = this.d, cnt = {};
        for (let n = 1; n <= d.daysInMonth; n++) {
            const day = d.days[String(n)];
            if (!day) continue;
            const seen = {};
            this._entries(day).forEach(en => en.ids.forEach(id => { seen[id] = true; }));
            Object.keys(seen).forEach(id => { cnt[id] = (cnt[id] || 0) + 1; });
        }
        return cnt;
    },

    _filled() {
        const d = this.d;
        let n = 0;
        for (let i = 1; i <= d.daysInMonth; i++) {
            const day = d.days[String(i)];
            if (day && this._entries(day).length) n++;
        }
        return n;
    },

    // ── Tampilan ────────────────────────────────────────────
    render() {
        const root = this._root();
        if (!root) return;
        if (!this.d) {
            root.innerHTML = this._hero() + (this.err
                ? `<div class="jjm-empty"><i class="fas fa-triangle-exclamation"></i><p>${this._e(this.err)}</p>
                    <button type="button" class="jjm-btn" onclick="jadwalJagaManajer.load(false)"><i class="fas fa-rotate"></i> Coba lagi</button></div>`
                : '<div class="jjm-empty"><i class="fas fa-spinner fa-spin"></i><p>Memuat jadwal jaga...</p></div>');
            return;
        }
        const d = this.d;
        const waiting = d.tukar.filter(x => x.status === 'Menunggu').length;
        const filled = this._filled();
        const people = Object.keys(this._counts()).length;
        const swapOk = d.tukar.filter(x => x.status === 'Disetujui').length;
        const years = [];
        for (let y = new Date().getFullYear() - 2; y <= new Date().getFullYear() + 1; y++) years.push(y);
        if (years.indexOf(this.year) === -1) years.push(this.year);

        const upd = new Date(this._at);
        const updTxt = ('0' + upd.getHours()).slice(-2) + '.' + ('0' + upd.getMinutes()).slice(-2);

        root.innerHTML = this._hero() + `
        <div class="jjm-card jjm-bar">
            <div class="jjm-f jjm-f-grow"><label>UNIT</label>
                <select onchange="jadwalJagaManajer.setUnit(this.value)">${d.units.map(u => `<option value="${this._e(u)}"${u === d.unit ? ' selected' : ''}>${this._e(u)}</option>`).join('')}</select></div>
            <div class="jjm-f jjm-f-grow"><label>BULAN</label>
                <select onchange="jadwalJagaManajer.setMonth(this.value)">${this.BULAN.map((b, i) => `<option value="${i + 1}"${i + 1 === d.month ? ' selected' : ''}>${b}</option>`).join('')}</select></div>
            <div class="jjm-f"><label>TAHUN</label>
                <select onchange="jadwalJagaManajer.setYear(this.value)">${years.map(y => `<option value="${y}"${y === d.year ? ' selected' : ''}>${y}</option>`).join('')}</select></div>
            <div class="jjm-acts">
                <button type="button" class="jjm-btn" onclick="jadwalJagaManajer.manual()" title="Terakhir dimuat ${updTxt}"><i class="fas fa-rotate"></i><span>Muat ulang</span></button>
                <button type="button" class="jjm-btn" onclick="jadwalJagaManajer.cetak()"><i class="fas fa-print"></i><span>Cetak</span></button>
                <button type="button" class="jjm-btn jjm-btn-green" onclick="jadwalJagaManajer.exportExcel(this)"><i class="fas fa-file-excel"></i><span>Export Excel</span></button>
            </div>
        </div>

        <div class="jjm-stats">
            ${this._stat('fa-calendar-check', 'teal', `${filled}/${d.daysInMonth}`, 'Hari terisi')}
            ${this._stat('fa-users', 'indigo', people, 'Petugas jaga')}
            ${this._stat('fa-right-left', 'amber', d.tukar.length, `Tukar jadwal${swapOk ? ` (${swapOk} disetujui)` : ''}`)}
            ${this._stat('fa-hourglass-half', 'orange', d.menungguAnda, 'Menunggu Anda')}
        </div>

        <div class="jjm-tabs">
            <button type="button" class="jjm-tab${this.tab === 'jadwal' ? ' on' : ''}" onclick="jadwalJagaManajer.setTab('jadwal')"><i class="fas fa-calendar-days"></i> Jadwal jaga</button>
            <button type="button" class="jjm-tab${this.tab === 'tukar' ? ' on' : ''}" onclick="jadwalJagaManajer.setTab('tukar')"><i class="fas fa-right-left"></i> Tukar jadwal${waiting ? `<span class="jjm-badge">${waiting}</span>` : ''}</button>
        </div>

        <div id="jjm-panel">${this.tab === 'tukar' ? this._tukarHtml() : this._jadwalHtml()}</div>`;
        if (this.tab === 'jadwal') { this._paintPeople(); this._paintDays(); }
    },

    _hero() {
        return `<div class="jjm-hero">
            <div class="jjm-hero-ic"><i class="fas fa-user-clock"></i></div>
            <div class="jjm-hero-tx"><h2>Jadwal Jaga Operator</h2>
            <p>Pantau jadwal jaga dan tukar jadwal per unit operator. Jadwal ikut berubah otomatis kalau admin atau pemegang jadwal mengubahnya.</p></div>
            <span class="jjm-view"><i class="fas fa-eye"></i> Hanya dilihat</span>
        </div>`;
    },

    _stat(ic, tone, val, label) {
        return `<div class="jjm-card jjm-stat"><div class="jjm-stat-ic ${tone}"><i class="fas ${ic}"></i></div>
            <div><b>${this._e(val)}</b><small>${this._e(label)}</small></div></div>`;
    },

    _jadwalHtml() {
        const d = this.d;
        if (!d.hasRoster) {
            return `<div class="jjm-empty"><i class="fas fa-calendar-xmark"></i>
                <p>Jadwal jaga ${this.BULAN[d.month - 1]} ${d.year} untuk unit ${this._e(d.unit)} belum diatur.</p></div>`;
        }
        const pct = d.daysInMonth ? Math.round(this._filled() * 100 / d.daysInMonth) : 0;
        return `
        <div class="jjm-card jjm-prog">
            <div class="jjm-prog-tx"><b>${this._filled()}</b> dari ${d.daysInMonth} hari terisi <span>(${pct}%)</span>
                <div class="jjm-track"><div style="width:${pct}%"></div></div></div>
            <label class="jjm-chk"><input type="checkbox" ${this.onlySwap ? 'checked' : ''} onchange="jadwalJagaManajer.toggleSwap(this.checked)"> Hanya hari yang ada tukar jadwal</label>
        </div>
        <div class="jjm-body">
            <aside class="jjm-card jjm-side">
                <div class="jjm-side-h"><i class="fas fa-users-line"></i> Petugas</div>
                <p>Ketuk nama untuk melihat semua jadwalnya.</p>
                <div class="jjm-search"><i class="fas fa-magnifying-glass"></i>
                    <input type="text" placeholder="Cari nama..." value="${this._e(this.q)}" oninput="jadwalJagaManajer.setQuery(this.value)"></div>
                <div id="jjm-people" class="jjm-people"></div>
            </aside>
            <div id="jjm-days" class="jjm-days"></div>
        </div>`;
    },

    _paintPeople() {
        const el = this._$('jjm-people');
        if (!el || !this.d) return;
        const cnt = this._counts();
        const q = this.q.trim().toLowerCase();
        const ids = Object.keys(cnt).filter(id => !q || this._name(id).toLowerCase().indexOf(q) !== -1)
            .sort((a, b) => this._name(a).localeCompare(this._name(b)));
        el.innerHTML = ids.length ? ids.map(id => `
            <button type="button" class="jjm-person${this.pick === id ? ' on' : ''}" onclick="jadwalJagaManajer.togglePick('${this._e(id)}')">
                <span class="jjm-av">${this._e(this._initials(this._name(id)))}</span>
                <span class="jjm-pn">${this._e(this._name(id))}</span>
                <span class="jjm-cnt">${cnt[id]}</span>
            </button>`).join('') : '<div class="jjm-none">Tidak ada nama yang cocok.</div>';
    },

    _paintDays() {
        const el = this._$('jjm-days');
        const d = this.d;
        if (!el || !d) return;
        const swaps = this._swapSet();
        const tp = String(d.today || '').split('-');
        const todayNum = (parseInt(tp[0], 10) === d.year && parseInt(tp[1], 10) === d.month) ? parseInt(tp[2], 10) : 0;
        let html = '';
        for (let n = 1; n <= d.daysInMonth; n++) {
            const day = d.days[String(n)] || { sessions: {}, petugas: [] };
            const entries = this._entries(day);
            const nSwap = ((d.swaps || []).filter(x => x.day === n)).length;
            if (this.pick && !entries.some(en => en.ids.indexOf(this.pick) !== -1)) continue;
            if (this.onlySwap && !nSwap) continue;
            const dow = new Date(Date.UTC(d.year, d.month - 1, n)).getUTCDay();
            const showLabel = (d.sessions || []).length > 1 || entries.length > 1;
            const rows = entries.length ? entries.map(en => `
                <div class="jjm-sess">
                    ${showLabel ? `<div class="jjm-sl">${this._e(en.label)}${en.time ? ` <small>${this._e(en.time)}</small>` : ''}</div>` : ''}
                    <div class="jjm-chips">${en.ids.map(id => {
                        const sw = swaps[`${n}|${en.key}|${id}`];
                        const cls = 'jjm-chip' + (sw ? ' sw' : '') + (this.pick === id ? ' pk' : '');
                        return `<span class="${cls}"${sw ? ` title="Menggantikan ${this._e(sw.menggantikan)} (tukar jadwal disetujui)"` : ''}>${sw ? '<i class="fas fa-right-left"></i>' : ''}${this._e(this._name(id))}${sw ? ` <em>(ganti ${this._e(sw.menggantikan)})</em>` : ''}</span>`;
                    }).join('')}</div>
                </div>`).join('') : '<div class="jjm-none">Belum ada petugas.</div>';
            html += `
            <div class="jjm-day${dow === 0 ? ' sun' : ''}${n === todayNum ? ' today' : ''}">
                <div class="jjm-day-h">
                    <span class="jjm-num">${n}</span>
                    <div class="jjm-dn"><b>${this.HARI[dow]}</b><small>${n} ${this.BULAN[d.month - 1]} ${d.year}</small></div>
                    ${n === todayNum ? '<span class="jjm-pill today">Hari ini</span>' : ''}
                    ${nSwap ? `<span class="jjm-pill swap"><i class="fas fa-right-left"></i> ${nSwap} tukar</span>` : ''}
                    <span class="jjm-pill ${entries.length ? 'ok' : 'empty'}">${entries.length ? '<i class="fas fa-check"></i> Terisi' : 'Kosong'}</span>
                </div>
                <div class="jjm-day-b">${rows}</div>
            </div>`;
        }
        el.innerHTML = html || '<div class="jjm-empty"><i class="fas fa-filter-circle-xmark"></i><p>Tidak ada hari yang cocok dengan filter.</p></div>';
    },

    _chip(s) {
        const m = { Menunggu: ['wait', 'fa-hourglass-half'], Disetujui: ['ok', 'fa-circle-check'], Ditolak: ['no', 'fa-circle-xmark'], Dibatalkan: ['off', 'fa-ban'] };
        const x = m[s] || ['wait', 'fa-clock'];
        return `<span class="jjm-st ${x[0]}"><i class="fas ${x[1]}"></i> ${this._e(s)}</span>`;
    },

    _tukarHtml() {
        const d = this.d;
        if (!d.tukar.length) {
            return `<div class="jjm-empty"><i class="fas fa-right-left"></i>
                <p>Belum ada pengajuan tukar jadwal di ${this._e(d.unit)} pada ${this.BULAN[d.month - 1]} ${d.year}.</p></div>`;
        }
        return `<div class="jjm-tlist">${d.tukar.map(x => `
            <div class="jjm-tcard ${x.status === 'Disetujui' ? 'ok' : (x.status === 'Ditolak' || x.status === 'Dibatalkan' ? 'no' : 'wait')}">
                <div class="jjm-tc-top"><b>${this._e(x.userNama)} <i class="fas fa-right-left"></i> ${this._e(x.partnerNama)}</b>${this._chip(x.status)}</div>
                <div class="jjm-swap">
                    <div><small>${this._e(x.userNama)} menjaga</small><b>${this._e(this._tgl(x.dateA))} · ${this._e(x.labelA)}</b></div>
                    <div><small>${this._e(x.partnerNama)} menjaga</small><b>${this._e(this._tgl(x.dateB))} · ${this._e(x.labelB)}</b></div>
                </div>
                ${x.alasan ? `<div class="jjm-why"><i class="fas fa-comment"></i> ${this._e(x.alasan)}</div>` : ''}
                ${x.status === 'Disetujui' ? `<div class="jjm-res ok"><i class="fas fa-circle-check"></i> Disetujui ${this._e(x.approverNama)} - jadwal sudah berubah.${x.catatan ? ` Catatan: ${this._e(x.catatan)}` : ''}</div>` : ''}
                ${x.status === 'Ditolak' ? `<div class="jjm-res no"><i class="fas fa-circle-xmark"></i> Ditolak ${this._e(x.approverNama)}.${x.catatan ? ` Catatan: ${this._e(x.catatan)}` : ''}</div>` : ''}
                ${x.status === 'Menunggu' ? '<div class="jjm-res wait"><i class="fas fa-hourglass-half"></i> Menunggu persetujuan Manajer Operasi dan Jaringan.</div>' : ''}
                ${x.bisaAct ? '<div class="jjm-tc-act"><button type="button" class="jjm-btn jjm-btn-orange" onclick="jadwalJagaManajer.bukaApproval()"><i class="fas fa-clipboard-check"></i> Buka &amp; proses</button></div>' : ''}
            </div>`).join('')}</div>`;
    },

    // ── Cetak & Excel ───────────────────────────────────────
    _tableRows() {
        const d = this.d;
        const cols = (d.sessions || []).slice();
        const hasPetugas = Object.keys(d.days).some(k => (d.days[k].petugas || []).length);
        const head = ['Tgl', 'Hari'].concat(cols.map(c => c.label + (c.time ? ' (' + c.time + ')' : '')));
        if (hasPetugas) head.push('Petugas');
        const rows = [];
        for (let n = 1; n <= d.daysInMonth; n++) {
            const day = d.days[String(n)] || { sessions: {}, petugas: [] };
            const dow = new Date(Date.UTC(d.year, d.month - 1, n)).getUTCDay();
            const r = [n, this.HARI[dow]];
            cols.forEach(c => r.push(((day.sessions && day.sessions[c.key]) || []).map(id => this._name(id)).join(', ')));
            if (hasPetugas) r.push((day.petugas || []).map(id => this._name(id)).join(', '));
            rows.push(r);
        }
        return { head, rows };
    },

    cetak() {
        const d = this.d;
        if (!d || !d.hasRoster) { if (typeof toast !== 'undefined') toast.error('Belum ada jadwal untuk dicetak'); return; }
        const t = this._tableRows();
        const w = window.open('', '_blank');
        if (!w) { if (typeof toast !== 'undefined') toast.error('Pop-up diblokir browser. Izinkan pop-up lalu coba lagi.'); return; }
        const th = t.head.map(h => `<th>${this._e(h)}</th>`).join('');
        const tr = t.rows.map(r => `<tr>${r.map(c => `<td>${this._e(c)}</td>`).join('')}</tr>`).join('');
        w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Jadwal Jaga ${this._e(d.unit)} ${this.BULAN[d.month - 1]} ${d.year}</title>
            <style>body{font-family:Arial,sans-serif;font-size:12px;color:#111;margin:20px}h2{margin:0 0 4px;font-size:16px}p{margin:0 0 12px;color:#555}
            table{border-collapse:collapse;width:100%}th,td{border:1px solid #444;padding:5px 7px;text-align:left;vertical-align:top}th{background:#e5e7eb}</style></head>
            <body><h2>JADWAL JAGA OPERATOR - ${this._e(d.unit)}</h2><p>${this.BULAN[d.month - 1]} ${d.year}</p>
            <table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>
            <script>window.onload=function(){window.print();};<\/script></body></html>`);
        w.document.close();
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

    async exportExcel(btn) {
        const d = this.d;
        if (!d || !d.hasRoster) { if (typeof toast !== 'undefined') toast.error('Belum ada jadwal untuk diexport'); return; }
        if (btn) btn.disabled = true;
        try {
            await this._ensureXlsx();
            const t = this._tableRows();
            const aoa = [['JADWAL JAGA OPERATOR - ' + d.unit], [this.BULAN[d.month - 1] + ' ' + d.year], t.head].concat(t.rows);
            const ws = XLSX.utils.aoa_to_sheet(aoa);
            ws['!cols'] = t.head.map((h, i) => ({ wch: i === 0 ? 5 : (i === 1 ? 10 : 32) }));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Jadwal Jaga');
            XLSX.writeFile(wb, `Jadwal_Jaga_${d.unit.replace(/\s+/g, '_')}_${this.BULAN[d.month - 1]}_${d.year}.xlsx`);
        } catch (e) {
            if (typeof toast !== 'undefined') toast.error(e.message || 'Gagal export Excel');
        } finally {
            if (btn) btn.disabled = false;
        }
    }
};

window.jadwalJagaManajer = jadwalJagaManajer;
window.initJadwalJagaManajer = () => jadwalJagaManajer.init();

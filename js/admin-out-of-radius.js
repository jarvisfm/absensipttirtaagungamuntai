/**
 * Portal Karyawan - Admin: Rekap & Approval Absen Luar Radius
 *
 * Halaman di menu Admin > Data & Rekap > "Absen Luar Radius". Admin bisa
 * melihat SELURUH laporan absen luar radius (semua karyawan, semua approver)
 * dan meng-approve laporan yang belum ditinjau.
 *
 * - Data  : api.getAllOutOfRadiusReports()  (sudah ada di Outofradius.gs)
 * - Approve: api.approveOutOfRadiusReport() (sudah ada, TIDAK ada perubahan backend)
 * - Penanda "diapprove oleh admin": nama approver disimpan sebagai
 *   "Admin (Nama)" di kolom approvedBy, jadi keterangannya juga ikut muncul
 *   di halaman Approval Asmen/Manajer/Direktur & Rekap tanpa kode tambahan.
 * - Tampilan memakai ulang approvalUI (izin.js) supaya sama dengan tab
 *   "Absen Luar Radius" di halaman Approval.
 */
const adminOutOfRadius = {
    reports: [],
    _bound: false,

    async init() {
        this._bindOnce();

        const monthInput = document.getElementById('oor-admin-month');
        if (monthInput && !monthInput.value) {
            const today = (typeof dateTime !== 'undefined' && dateTime.getLocalDate)
                ? dateTime.getLocalDate()
                : new Date().toISOString().substring(0, 10);
            monthInput.value = today.substring(0, 7);
        }
        await this.load();
    },

    _bindOnce() {
        if (this._bound) return;
        this._bound = true;

        ['oor-admin-month', 'oor-admin-type', 'oor-admin-status'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('change', () => this.render());
        });
        const nameEl = document.getElementById('oor-admin-name');
        if (nameEl) nameEl.addEventListener('input', () => this.render());

        const refresh = document.getElementById('btn-oor-admin-refresh');
        if (refresh) refresh.addEventListener('click', () => this.load());
    },

    async load() {
        const list = document.getElementById('oor-admin-list');
        if (list && window.approvalUI) {
            list.innerHTML = approvalUI.empty('fa-spinner fa-spin', 'Memuat laporan absen luar radius...');
        }
        try {
            const result = await api.getAllOutOfRadiusReports();
            this.reports = (result.success && Array.isArray(result.data)) ? result.data : [];
        } catch (e) {
            console.error('Gagal memuat laporan luar radius (admin):', e);
            this.reports = [];
            if (window.toast) toast.error('Gagal memuat laporan absen luar radius');
        }
        this._populateTypeFilter();
        this.render();
    },

    // Isi dropdown "Jenis Absen" dari jenis yang benar-benar ada di data.
    _populateTypeFilter() {
        const select = document.getElementById('oor-admin-type');
        if (!select) return;
        const prev = select.value;
        const labels = [...new Set(this.reports.map(r => r.typeLabel).filter(Boolean))].sort();
        select.innerHTML = '<option value="">Semua</option>' +
            labels.map(l => `<option value="${approvalUI.esc(l)}">${approvalUI.esc(l)}</option>`).join('');
        select.value = labels.includes(prev) ? prev : '';
    },

    _filtered() {
        const month = (document.getElementById('oor-admin-month') || {}).value || '';
        const name = ((document.getElementById('oor-admin-name') || {}).value || '').trim().toLowerCase();
        const type = (document.getElementById('oor-admin-type') || {}).value || '';
        const status = (document.getElementById('oor-admin-status') || {}).value || '';

        return this.reports
            .filter(r => !month || String(r.date || '').startsWith(month))
            .filter(r => !name || String(r.userName || '').toLowerCase().includes(name))
            .filter(r => !type || r.typeLabel === type)
            .filter(r => {
                if (!status) return true;
                const s = r.status || 'pending';
                return s === status;
            })
            .sort((a, b) => (String(b.date || '') + String(b.time || '')).localeCompare(String(a.date || '') + String(a.time || '')));
    },

    _isAdminApproval(r) {
        return /^admin\b/i.test(String(r.approvedBy || '').trim());
    },

    render() {
        const container = document.getElementById('oor-admin-list');
        if (!container || !window.approvalUI) return;
        const ui = approvalUI;
        container.classList.add('ap-list');

        const rows = this._filtered();

        // Ringkasan (mengikuti filter yang aktif)
        const summary = document.getElementById('oor-admin-summary');
        if (summary) {
            const cnt = s => rows.filter(r => (r.status || 'pending') === s).length;
            summary.innerHTML =
                `<span><b>${rows.length}</b> laporan</span>` +
                `<span style="color:#B45309;"><b>${cnt('pending')}</b> menunggu</span>` +
                `<span style="color:#059669;"><b>${cnt('approved')}</b> sudah ditinjau</span>` +
                `<span style="color:#DC2626;"><b>${cnt('rejected')}</b> ditolak</span>`;
        }

        if (rows.length === 0) {
            container.innerHTML = ui.empty('fa-location-dot', 'Tidak ada laporan absen luar radius untuk filter ini');
            return;
        }

        const html = rows.map(r => {
            const isDone = r.status === 'approved';
            const isRejected = r.status === 'rejected';
            const accent = isDone ? '#10B981' : (isRejected ? '#EF4444' : '#F59E0B');

            let stateHtml;
            if (isDone) {
                const byAdmin = this._isAdminApproval(r);
                stateHtml = `<span class="ap-state ap-tone-ok"><i class="fas fa-check-circle"></i> Sudah Ditinjau</span>
                    <div class="ap-note-extra">${byAdmin ? 'Diapprove oleh ' : 'Oleh '}${ui.esc(r.approvedBy)}</div>`;
            } else if (isRejected) {
                stateHtml = `<span class="ap-state ap-tone-bad"><i class="fas fa-times-circle"></i> Ditolak</span>
                    <div class="ap-note-extra">Oleh ${ui.esc(r.rejectedBy)}${r.rejectedNote ? ' - ' + ui.esc(r.rejectedNote) : ''}</div>`;
            } else {
                stateHtml = `<span class="ap-state ap-tone-wait"><i class="fas fa-hourglass-half"></i> Menunggu Ditinjau</span>`;
            }

            const actionHtml = (!isDone && !isRejected)
                ? `<button type="button" class="ap-btn ap-btn-success" onclick="adminOutOfRadius.approve('${ui.esc(r.id)}')"><i class="fas fa-check"></i> Approve (Admin)</button>`
                : '<span class="ap-muted">-</span>';

            const locHtml = `<div class="ap-date-main">${ui.esc(r.date)} &middot; ${ui.esc(r.time)}</div>
                <div class="ap-date-sub"><span>${r.distance ? ui.esc(String(r.distance)) + 'm dari ' : ''}${ui.esc(r.nearestOffice || 'kantor')}</span></div>`;

            const noteHtml = `<div class="ap-note" title="${ui.esc(r.note || '')}">${r.note ? ui.esc(r.note) : '<span class="ap-muted">-</span>'}</div>
                ${r.photo ? `<img class="ap-photo" src="${ui.esc(r.photo)}" alt="Foto laporan" onclick="window.open(this.src,'_blank')">` : ''}`;

            return ui.row(accent, [
                { cls: 'ap-c-who', html: ui.who(r.userName || 'Tidak diketahui', []) },
                { label: 'Jenis Absen', html: ui.chip(r.typeLabel || 'Absen', 'fa-location-dot') },
                { label: 'Waktu & Lokasi', html: locHtml },
                { cls: 'ap-c-note', label: 'Alasan', html: noteHtml },
                { cls: 'ap-c-prog', label: 'Status', html: stateHtml },
                { cls: 'ap-c-act', html: actionHtml }
            ]);
        }).join('');

        container.innerHTML = ui.board(
            ['Pemohon', 'Jenis Absen', 'Waktu & Lokasi', 'Alasan', 'Status', 'Aksi'],
            html,
            'ap-oor'
        );
    },

    async approve(id) {
        const report = this.reports.find(r => String(r.id) === String(id));
        if (!report) return;

        const ok = window.confirm(
            `Approve absen ${report.typeLabel || ''} milik ${report.userName || ''} ` +
            `(${report.date} ${report.time}) sebagai Admin?`
        );
        if (!ok) return;

        const currentUser = auth.getCurrentUser();
        const adminName = `Admin (${currentUser?.name || 'Admin'})`;

        try {
            const result = await api.approveOutOfRadiusReport(id, { name: adminName, role: 'admin' });
            if (result.success) {
                toast.success('Laporan di-approve oleh Admin');
                report.status = 'approved';
                report.approvedBy = adminName;
                this.render();
            } else {
                toast.error(result.error || 'Gagal meng-approve laporan');
            }
        } catch (e) {
            console.error('Error approve laporan luar radius (admin):', e);
            toast.error('Terjadi kesalahan');
        }
    }
};

window.adminOutOfRadius = adminOutOfRadius;
window.initOutOfRadiusReports = () => adminOutOfRadius.init();

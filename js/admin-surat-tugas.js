/**
 * Portal Karyawan - Admin: Approval Surat Tugas (SPPD) & Sanggahan Absensi
 * PT. Tirta Agung Amuntai
 *
 * Halaman khusus Admin untuk meninjau pengajuan karyawan sekaligus (dipilih
 * lewat dropdown "Jenis Dokumen" di atas filter Status - lihat index.html
 * #st-doctype-filter), satu pintu approval untuk semuanya:
 *
 * 1) Surat Tugas (SPPD) - begitu di-approve, Attendance karyawan otomatis
 *    ditandai Dinas Luar untuk seluruh rentang tanggalnya (lihat
 *    approveSuratTugasData() di Surattugas.gs).
 * 2) Sanggahan Absensi - begitu di-approve, sesi absen yang disanggah
 *    (mis. Istirahat/Selesai Istirahat karena jaringan mati) otomatis
 *    ditandai "Hadir (Kendala Teknis)" di Attendance (lihat
 *    approveSanggahanAbsensi() di SanggahanAbsensi.gs).
 * 3) SPK (Surat Perintah Kerja) - PENAMBAHAN (2026-09-09), khusus petugas
 *    lapangan Transmisi & Distribusi. Begitu di-approve, HANYA sesi-sesi
 *    yang dipilih karyawan (bukan seluruh hari, beda dengan Surat Tugas)
 *    otomatis ditandai "SPK" di Attendance (lihat approveSpkData() di
 *    Spk.gs).
 *
 * Kalau ditolak (jenis manapun), TIDAK ada efek apapun ke Attendance.
 *
 * rawData/renderSuratTugas* menangani SPPD (kode ASLI, tidak diubah logic-nya).
 * sanggahanRawData/renderSanggahan* menangani Sanggahan Absensi (juga tidak
 * diubah logic-nya). spkRawData/renderSpk* adalah bagian BARU untuk SPK -
 * ditambahkan mengikuti pola persis yang sama seperti Sanggahan Absensi di
 * atasnya, supaya ketiganya bisa gantian tampil lewat docType.
 */
const adminSuratTugas = {
    docType: 'surat_tugas', // 'surat_tugas' | 'sanggahan_absensi' | 'spk'
    rawData: [],
    sanggahanRawData: [],
    spkRawData: [],
    filterStatus: '',
    filterMonth: '', // TAMBAHAN (2 Oktober 2026): format "YYYY-MM" dari <input type="month">, kosong = semua bulan
    filterName: '', // TAMBAHAN (2 Oktober 2026): pencarian nama karyawan, kosong = semua nama
    selectedIds: {}, // [TAMBAHAN] id pengajuan yang dicentang untuk disetujui sekaligus (hanya yang status Menunggu)

    async init() {
        this.filterStatus = '';
        this.selectedIds = {};
        this.docType = 'surat_tugas';

        // TAMBAHAN (2 Oktober 2026): filter Nama - berlaku untuk ketiga jenis
        // dokumen sekaligus (lihat getFiltered() di bawah). Pakai event 'input'
        // (bukan 'onchange') supaya hasil langsung tersaring sambil mengetik,
        // sama seperti pola #employee-search di karyawan.js.
        const nameFilter = document.getElementById('st-name-filter');
        if (nameFilter) {
            nameFilter.value = '';
            nameFilter.addEventListener('input', (e) => {
                this.filterName = e.target.value.trim().toLowerCase();
                this.render();
            });
        }

        const docTypeFilter = document.getElementById('st-doctype-filter');
        if (docTypeFilter) {
            docTypeFilter.value = 'surat_tugas';
            docTypeFilter.onchange = (e) => {
                this.docType = e.target.value;
                this.selectedIds = {};
                this.render();
            };
        }

        const statusFilter = document.getElementById('st-status-filter');
        if (statusFilter) {
            statusFilter.value = '';
            statusFilter.onchange = (e) => {
                this.filterStatus = e.target.value;
                this.render();
            };
        }

        // TAMBAHAN (2 Oktober 2026): filter Bulan - berlaku untuk ketiga jenis
        // dokumen sekaligus (lihat getFiltered() di bawah), murni render ulang
        // dari data yang sudah dimuat (sama seperti filterStatus di atas),
        // tidak perlu fetch ulang ke server.
        const monthFilter = document.getElementById('st-month-filter');
        if (monthFilter) {
            monthFilter.value = '';
            monthFilter.onchange = (e) => {
                this.filterMonth = e.target.value;
                this.render();
            };
        }

        await this.loadData();
        this.render();
    },

    async loadData() {
        try {
            const result = await api.getAllSuratTugas();
            this.rawData = result.success ? (result.data || []) : [];
        } catch (e) {
            console.error('Error loading Surat Tugas:', e);
            this.rawData = [];
        }
        this.rawData.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

        try {
            const result = await api.getAllSanggahanAbsensi();
            this.sanggahanRawData = result.success ? (result.data || []) : [];
        } catch (e) {
            console.error('Error loading Sanggahan Absensi:', e);
            this.sanggahanRawData = [];
        }
        this.sanggahanRawData.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

        // PENAMBAHAN (2026-09-09): muat juga data SPK - pola sama persis
        // seperti Sanggahan Absensi di atas.
        try {
            const result = await api.getAllSpk();
            this.spkRawData = result.success ? (result.data || []) : [];
        } catch (e) {
            console.error('Error loading SPK:', e);
            this.spkRawData = [];
        }
        this.spkRawData.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },

    getFiltered() {
        const source = this.docType === 'sanggahan_absensi' ? this.sanggahanRawData
            : this.docType === 'spk' ? this.spkRawData
            : this.rawData;

        let filtered = source;
        if (this.filterStatus) {
            filtered = filtered.filter(row => (row.status || 'pending') === this.filterStatus);
        }

        // TAMBAHAN (2 Oktober 2026): filter Nama. row.userName dipakai ketiga
        // jenis dokumen (lihat kolom "Karyawan" di render*() masing-masing di
        // bawah); Sanggahan Absensi kadang fallback ke row.nama kalau
        // userName kosong (sama seperti yang sudah ditulis di
        // renderSanggahan()/renderMobileCardsSanggahan() di atas).
        if (this.filterName) {
            filtered = filtered.filter(row => {
                const nama = row.userName || row.nama || '';
                return nama.toLowerCase().includes(this.filterName);
            });
        }

        // TAMBAHAN (2 Oktober 2026): filter Bulan. Field tanggalnya beda nama
        // per jenis dokumen (lihat render*() masing-masing di bawah untuk kolom
        // Tanggal yang ditampilkan): Sanggahan Absensi pakai row.date, SPK pakai
        // row.tanggal, Surat Tugas (SPPD) punya RENTANG tanggalMulai..tanggalSelesai
        // (bisa lebih dari 1 hari, lihat _formatTanggal()) - jadi dicocokkan kalau
        // bulan yang dipilih beririsan dengan rentangnya, bukan cuma tanggal mulai
        // saja, supaya SPPD yang menyeberang akhir/awal bulan tetap muncul benar
        // di kedua bulan tersebut.
        if (this.filterMonth) {
            filtered = filtered.filter(row => {
                if (this.docType === 'sanggahan_absensi') {
                    return (row.date || '').startsWith(this.filterMonth);
                }
                if (this.docType === 'spk') {
                    return (row.tanggal || '').startsWith(this.filterMonth);
                }
                const mulai = row.tanggalMulai || '';
                const selesai = row.tanggalSelesai || mulai;
                if (!mulai) return false;
                // "YYYY-MM" dibandingkan sebagai string vs "YYYY-MM-DD" tetap
                // valid secara leksikografis untuk perbandingan rentang ini.
                return this.filterMonth + '-01' <= selesai && this.filterMonth + '-31' >= mulai;
            });
        }

        return filtered;
    },

    // [TAMBAHAN] Tampilkan dokumen (fileUrl Surat Tugas/SPK, sudah dalam
    // format .../preview) langsung lewat iframe di dalam modal - pola sama
    // persis seperti cuti.showRincianPeraturan() di cuti.js - supaya tidak
    // perlu buka tab baru & minta akses.
    showDokumen(fileUrl) {
        const iframe = document.getElementById('modal-view-dokumen-approval-iframe');
        const modal = document.getElementById('modal-view-dokumen-approval');
        if (!iframe || !modal || !fileUrl) return;
        iframe.src = fileUrl;
        modal.style.display = 'flex';
    },

    _statusLabel(status) {
        const labels = { pending: 'Menunggu', approved: 'Disetujui', rejected: 'Ditolak' };
        return labels[status || 'pending'] || status;
    },

    _formatTanggal(row) {
        if (row.tanggalMulai === row.tanggalSelesai) return row.tanggalMulai || '-';
        return `${row.tanggalMulai || '-'} s.d. ${row.tanggalSelesai || '-'}`;
    },

    _renderThead() {
        const thead = document.getElementById('surat-tugas-approval-thead');
        if (!thead) return;
        if (this.docType === 'sanggahan_absensi') {
            thead.innerHTML = `<tr>
                   <th>${this._thSelectAll()}Karyawan</th>
                   <th>Tanggal Absensi</th>
                   <th>Sesi Bermasalah</th>
                   <th>Keterangan</th>
                   <th>Bukti</th>
                   <th>Status</th>
                   <th>Aksi</th>
               </tr>`;
        } else if (this.docType === 'spk') {
            // PENAMBAHAN (2026-09-09)
            thead.innerHTML = `<tr>
                   <th>${this._thSelectAll()}Karyawan</th>
                   <th>Tanggal</th>
                   <th>Sesi Digantikan</th>
                   <th>Keterangan</th>
                   <th>Status</th>
                   <th>Aksi</th>
               </tr>`;
        } else {
            thead.innerHTML = `<tr>
                   <th>${this._thSelectAll()}Karyawan</th>
                   <th>No. Surat</th>
                   <th>Tujuan</th>
                   <th>Tanggal</th>
                   <th>Keterangan</th>
                   <th>Status</th>
                   <th>Aksi</th>
               </tr>`;
        }
    },

    render() {
        this._renderThead();
        if (this.docType === 'sanggahan_absensi') {
            this.renderSanggahan();
        } else if (this.docType === 'spk') {
            this.renderSpk();
        } else {
            this.renderSuratTugas();
        }
        this._ensureBulkBar();
        this._syncSelectionUi();
    },

    // ---- [TAMBAHAN] Approve SEKALIGUS (kotak centang di samping nama karyawan) ----
    // Berlaku untuk ketiga jenis dokumen (SPPD / Sanggahan Absensi / SPK) dan hanya
    // untuk yang berstatus Menunggu. Tiap pengajuan tetap diproses lewat API approve
    // yang SAMA dengan tombol centang per baris (satu per satu, berurutan), jadi efek
    // ke Attendance persis sama. Menolak tetap per pengajuan karena butuh catatan.
    _CHK_STYLE: 'width:18px;height:18px;accent-color:var(--color-success);cursor:pointer;vertical-align:middle;margin:0 10px 0 0;',

    _docLabel() {
        return this.docType === 'sanggahan_absensi' ? 'Sanggahan Absensi'
            : this.docType === 'spk' ? 'SPK' : 'Surat Tugas (SPPD)';
    },

    _esc(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    },

    _thSelectAll() {
        return `<input type="checkbox" id="st-chk-all" style="${this._CHK_STYLE}" title="Pilih semua yang menunggu" onchange="adminSuratTugas.toggleAll(this.checked)">`;
    },

    _chkHtml(row) {
        if ((row.status || 'pending') !== 'pending') return '<span style="display:inline-block;width:28px;"></span>';
        const id = String(row.id);
        return `<input type="checkbox" class="st-chk" data-id="${this._esc(id)}" ${this.selectedIds[id] ? 'checked' : ''} style="${this._CHK_STYLE}" title="Pilih untuk disetujui sekaligus" onchange="adminSuratTugas.toggleSel(this.dataset.id, this.checked)">`;
    },

    _pendingVisible() {
        return this.getFiltered().filter(r => (r.status || 'pending') === 'pending');
    },

    _selectedRows() {
        return this._pendingVisible().filter(r => this.selectedIds[String(r.id)]);
    },

    toggleSel(id, checked) {
        if (checked) this.selectedIds[String(id)] = true;
        else delete this.selectedIds[String(id)];
        this._syncSelectionUi();
    },

    toggleAll(checked) {
        this._pendingVisible().forEach(r => {
            if (checked) this.selectedIds[String(r.id)] = true;
            else delete this.selectedIds[String(r.id)];
        });
        this._syncSelectionUi();
    },

    clearSelection() {
        this.selectedIds = {};
        this._syncSelectionUi();
    },

    _ensureBulkBar() {
        let bar = document.getElementById('st-bulk-bar');
        if (bar) return bar;
        const card = document.querySelector('#page-surat-tugas-approval .reports-table-card');
        if (!card || !card.parentNode) return null;
        bar = document.createElement('div');
        bar.id = 'st-bulk-bar';
        bar.style.cssText = 'display:none;position:sticky;top:8px;z-index:20;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:0 0 12px;padding:10px 14px;border-radius:14px;background:#ECFDF5;border:1px solid #A7F3D0;box-shadow:0 6px 18px rgba(16,185,129,.15);';
        bar.innerHTML = `
            <div id="st-bulk-count" style="font-weight:700;color:#065F46;font-size:0.9rem;"></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" onclick="adminSuratTugas.clearSelection()" style="border:1px solid #D1D5DB;background:#fff;color:#374151;border-radius:10px;padding:8px 14px;font-weight:600;font-family:inherit;cursor:pointer;">Batal pilih</button>
                <button type="button" onclick="adminSuratTugas.approveSelected()" style="border:0;background:var(--color-success);color:#fff;border-radius:10px;padding:8px 16px;font-weight:700;font-family:inherit;cursor:pointer;"><i class="fas fa-check-double"></i> Setujui terpilih</button>
            </div>`;
        card.parentNode.insertBefore(bar, card);
        return bar;
    },

    _syncSelectionUi() {
        const sel = this._selectedRows();
        const pend = this._pendingVisible();
        document.querySelectorAll('.st-chk').forEach(el => { el.checked = !!this.selectedIds[el.dataset.id]; });
        const all = document.getElementById('st-chk-all');
        if (all) {
            all.checked = pend.length > 0 && sel.length === pend.length;
            all.indeterminate = sel.length > 0 && sel.length < pend.length;
            all.disabled = pend.length === 0;
        }
        const bar = this._ensureBulkBar();
        if (!bar) return;
        bar.style.display = sel.length ? 'flex' : 'none';
        const cnt = document.getElementById('st-bulk-count');
        if (cnt) cnt.innerHTML = `<i class="fas fa-circle-check"></i> ${sel.length} ${this._esc(this._docLabel())} dipilih`;
    },

    async approveSelected() {
        const rows = this._selectedRows();
        if (!rows.length) { toast.error('Belum ada pengajuan yang dipilih'); return; }
        const type = this.docType;
        const label = this._docLabel();
        const nameOf = r => r.userName || r.nama || '-';
        const names = rows.map(nameOf);
        const shown = names.slice(0, 6).map(n => this._esc(n)).join(', ') + (names.length > 6 ? ` dan ${names.length - 6} lainnya` : '');
        const warning = type === 'sanggahan_absensi' ? 'Sesi yang disanggah akan otomatis tercatat "Hadir (Kendala Teknis)" di Attendance.'
            : type === 'spk' ? 'Sesi yang dipilih akan otomatis tercatat "SPK" di absensi karyawan.'
            : 'Absensi karyawan untuk seluruh rentang tanggal tiap surat akan otomatis tercatat "Dinas Luar".';

        adminApprovalModal.open({
            mode: 'approve',
            title: `Setujui ${rows.length} ${label} sekaligus`,
            details: [
                { label: 'Jenis dokumen', value: label },
                { label: 'Jumlah', value: `${rows.length} pengajuan` },
                { label: 'Karyawan', value: shown }
            ],
            warning: warning,
            confirmLabel: `Setujui ${rows.length}`,
            onConfirm: async () => {
                const user = auth.getCurrentUser();
                const approver = { name: user?.name || '', nik: user?.nik || '' };
                const call = (id) => type === 'sanggahan_absensi' ? api.approveSanggahanAbsensi(id, approver)
                    : type === 'spk' ? api.approveSpk(id, approver)
                    : api.approveSuratTugas(id, approver);
                const btn = document.getElementById('ac-btn-confirm');
                let ok = 0;
                const gagal = [];
                for (let i = 0; i < rows.length; i++) {
                    const r = rows[i];
                    if (btn) btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Memproses ${i + 1}/${rows.length}...`;
                    try {
                        const res = await call(r.id);
                        if (res && res.success) {
                            ok++;
                            delete this.selectedIds[String(r.id)];
                        } else {
                            gagal.push(nameOf(r) + (res && res.error ? ` (${res.error})` : ''));
                        }
                    } catch (e) {
                        console.error('Error approve massal:', e);
                        gagal.push(nameOf(r));
                    }
                }
                if (ok > 0) {
                    await this.loadData();
                    this.render();
                }
                if (!gagal.length) {
                    toast.success(`${ok} ${label} disetujui.`);
                    return true;
                }
                if (ok > 0) {
                    toast.error(`${ok} disetujui, ${gagal.length} gagal: ${gagal.slice(0, 3).join('; ')}. Yang gagal masih tercentang, coba lagi.`);
                    return true;
                }
                toast.error(`Semua gagal disetujui: ${gagal.slice(0, 3).join('; ')}`);
                return false;
            }
        });
    },

    // ---- Surat Tugas (SPPD) - tampilan & logic ASLI, tidak diubah ----
    renderSuratTugas() {
        const tbody = document.getElementById('surat-tugas-approval-body');
        const cardsContainer = document.getElementById('surat-tugas-approval-mobile-cards');
        const data = this.getFiltered();

        if (!tbody) return;

        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</td></tr>';
            if (cardsContainer) cardsContainer.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</div>';
            return;
        }

        tbody.innerHTML = data.map(row => {
            const status = row.status || 'pending';
            const needsAction = status === 'pending';
            return `
            <tr>
                <td>${this._chkHtml(row)}${row.userName || '-'}</td>
                <td>${row.nomorSurat || '-'}</td>
                <td>${row.tujuan || '-'}</td>
                <td>${this._formatTanggal(row)}</td>
                <td>${row.keterangan || '-'}</td>
                <td><span class="status-badge ${status}">${this._statusLabel(status)}</span></td>
                <td style="white-space:nowrap;">
                    ${needsAction ? `
                        <button class="btn-action" style="background:rgba(16,185,129,0.1);color:var(--color-success);" title="Setujui" onclick="adminSuratTugas.approve('${row.id}')">
                            <i class="fas fa-check"></i>
                        </button>
                        <button class="btn-action" style="background:rgba(239,68,68,0.1);color:var(--color-danger);" title="Tolak" onclick="adminSuratTugas.reject('${row.id}')">
                            <i class="fas fa-times"></i>
                        </button>
                    ` : `<span class="status-badge ${status}">${this._statusLabel(status)}</span>`}
                    ${row.fileUrl ? `<button class="btn-action view" title="Lihat Dokumen" onclick="adminSuratTugas.showDokumen('${row.fileUrl}')"><i class="fas fa-file-lines"></i></button>` : ''}
                </td>
            </tr>`;
        }).join('');

        this.renderMobileCardsSuratTugas(data);
    },

    renderMobileCardsSuratTugas(data) {
        const container = document.getElementById('surat-tugas-approval-mobile-cards');
        if (!container) return;

        if (!data || data.length === 0) {
            container.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</div>';
            return;
        }

        container.innerHTML = data.map(row => {
            const status = row.status || 'pending';
            const needsAction = status === 'pending';
            return `
            <div class="mobile-card" style="margin-bottom:16px;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;">
                    <div>
                        <div style="font-weight:600;">${this._chkHtml(row)}${row.userName || '-'}</div>
                        <div style="font-size:0.8rem;color:var(--text-muted);">${row.nomorSurat || '-'}</div>
                    </div>
                    <span class="status-badge ${status}">${this._statusLabel(status)}</span>
                </div>
                <div style="font-size:0.85rem;margin-bottom:4px;"><strong>Tujuan:</strong> ${row.tujuan || '-'}</div>
                <div style="font-size:0.85rem;margin-bottom:4px;"><strong>Tanggal:</strong> ${this._formatTanggal(row)}</div>
                ${row.keterangan ? `<div style="font-size:0.85rem;margin-bottom:8px;"><strong>Keterangan:</strong> ${row.keterangan}</div>` : ''}
                <div style="display:flex;gap:8px;margin-top:8px;">
                    ${needsAction ? `
                        <button class="btn-action" style="flex:1;background:var(--color-success);color:#fff;" onclick="adminSuratTugas.approve('${row.id}')">
                            <i class="fas fa-check"></i> Setujui
                        </button>
                        <button class="btn-action" style="flex:1;background:var(--color-danger);color:#fff;" onclick="adminSuratTugas.reject('${row.id}')">
                            <i class="fas fa-times"></i> Tolak
                        </button>
                    ` : ''}
                    ${row.fileUrl ? `<button class="btn-action" style="flex:1;background:var(--bg-secondary);border:1px solid var(--border-color);" onclick="adminSuratTugas.showDokumen('${row.fileUrl}')"><i class="fas fa-file-lines"></i> Dokumen</button>` : ''}
                </div>
            </div>`;
        }).join('');
    },

    // DIPERBARUI (1 Oktober 2026): sebelumnya pakai confirm()/prompt() bawaan
    // browser (modal polos, tidak bisa diberi style, judulnya cuma menampilkan
    // nama domain). Sekarang pakai adminApprovalModal yang SAMA PERSIS dengan
    // yang sudah dipakai Sanggahan Absensi & SPK di file ini juga - supaya
    // tampilannya konsisten di seluruh halaman approval, dan detail Surat
    // Tugasnya (karyawan, nomor surat, tujuan, tanggal) langsung terlihat di
    // dalam modal, tidak cuma 1 baris teks generik seperti confirm() lama.
    async approve(id) {
        const row = this.rawData.find(r => String(r.id) === String(id));
        adminApprovalModal.open({
            mode: 'approve',
            title: 'Setujui Surat Tugas (SPPD)',
            details: [
                { label: 'Karyawan', value: row?.userName },
                { label: 'No. Surat', value: row?.nomorSurat },
                { label: 'Tujuan', value: row?.tujuan },
                { label: 'Tanggal', value: row ? this._formatTanggal(row) : '' },
                { label: 'Keterangan', value: row?.keterangan }
            ],
            warning: 'Absensi karyawan untuk seluruh rentang tanggal ini akan otomatis tercatat "Dinas Luar".',
            confirmLabel: 'Setujui',
            onConfirm: async () => {
                const user = auth.getCurrentUser();
                const approver = { name: user?.name || '', nik: user?.nik || '' };
                try {
                    const result = await api.approveSuratTugas(id, approver);
                    if (result.success) {
                        toast.success('Surat Tugas disetujui. Absensi karyawan otomatis tercatat Dinas Luar.');
                        await this.loadData();
                        this.render();
                        return true;
                    }
                    toast.error(result.error || 'Gagal menyetujui Surat Tugas');
                    return false;
                } catch (e) {
                    console.error('Error approve Surat Tugas:', e);
                    toast.error('Terjadi kesalahan');
                    return false;
                }
            }
        });
    },

    async reject(id) {
        const row = this.rawData.find(r => String(r.id) === String(id));
        adminApprovalModal.open({
            mode: 'reject',
            title: 'Tolak Surat Tugas (SPPD)',
            details: [
                { label: 'Karyawan', value: row?.userName },
                { label: 'No. Surat', value: row?.nomorSurat },
                { label: 'Tujuan', value: row?.tujuan },
                { label: 'Tanggal', value: row ? this._formatTanggal(row) : '' }
            ],
            confirmLabel: 'Tolak',
            onConfirm: async (catatan) => {
                const user = auth.getCurrentUser();
                const approver = { name: user?.name || '', nik: user?.nik || '' };
                try {
                    const result = await api.rejectSuratTugas(id, approver, catatan);
                    if (result.success) {
                        toast.success('Surat Tugas ditolak.');
                        await this.loadData();
                        this.render();
                        return true;
                    }
                    toast.error(result.error || 'Gagal menolak Surat Tugas');
                    return false;
                } catch (e) {
                    console.error('Error reject Surat Tugas:', e);
                    toast.error('Terjadi kesalahan');
                    return false;
                }
            }
        });
    },

    // ---- Sanggahan Absensi - BARU ----
    // Thumbnail bukti foto (klik untuk memperbesar). Sanggahan lama tanpa bukti tampil "-".
    _buktiThumb(row, size) {
        if (!row.buktiFileId) return '<span style="color:var(--text-muted);">-</span>';
        const px = size || 56;
        const id = String(row.buktiFileId).replace(/'/g, '');
        return `<img src="${sanggahanAbsensi.buktiThumbUrl(id)}" alt="Bukti" loading="lazy" onclick="adminSuratTugas.lihatBukti('${id}')" style="width:${px}px;height:${px}px;object-fit:cover;border-radius:8px;border:1px solid var(--border-color);cursor:zoom-in;display:block;" onerror="this.outerHTML='<a href=&quot;${sanggahanAbsensi.buktiViewUrl(id)}&quot; target=&quot;_blank&quot; rel=&quot;noopener&quot;>Lihat</a>'">`;
    },

    // Data pembanding untuk admin: riwayat sanggahan karyawan & kewajaran bukti.
    // Dihitung dari sanggahanRawData (semua sanggahan) - tanpa panggilan server tambahan.
    BATAS_SERING: 3, // lebih dari ini dalam 1 bulan -> peringatan
    _riwayatKaryawan(row) {
        const uid = String(row.userId || '');
        const bln = String(row.date || '').substring(0, 7);
        const semua = this.sanggahanRawData.filter(r => String(r.userId || '') === uid);
        const bulanIni = semua.filter(r => String(r.date || '').substring(0, 7) === bln).length;
        const d = new Date(String(row.date || '') + 'T00:00:00');
        let tiga = semua.length;
        if (!isNaN(d.getTime())) {
            const batas = new Date(d); batas.setMonth(batas.getMonth() - 3);
            tiga = semua.filter(r => { const x = new Date(String(r.date || '') + 'T00:00:00'); return !isNaN(x.getTime()) && x >= batas && x <= d; }).length;
        }
        const ditolak = semua.filter(r => r.status === 'rejected').length;
        return { bulanIni, tiga, ditolak, sering: bulanIni > this.BATAS_SERING };
    },

    _infoRiwayatHtml(row) {
        const h = this._riwayatKaryawan(row);
        const warna = h.sering ? 'var(--color-warning,#d97706)' : 'var(--text-muted)';
        return `<div style="font-size:0.72rem;color:${warna};margin-top:3px;">${h.sering ? '<i class="fas fa-triangle-exclamation"></i> ' : ''}Bulan ini ${h.bulanIni}x &middot; 3 bln ${h.tiga}x${h.ditolak ? ' &middot; ditolak ' + h.ditolak + 'x' : ''}</div>`;
    },

    _alasanHtml(row) {
        const a = sanggahanAbsensi.ALASAN[row.alasanKendala];
        return a ? `<div style="font-size:0.74rem;font-weight:600;color:var(--color-primary);margin-bottom:2px;"><i class="fas fa-circle-info"></i> ${a}</div>` : '';
    },

    // Info di bawah thumbnail: asal foto, waktu foto diambil, & peringatan kalau tidak sesuai tanggal absensi.
    _infoBuktiHtml(row) {
        if (!row.buktiFileId) return '';
        const sumber = row.buktiSumber === 'kamera' ? 'Kamera' : (row.buktiSumber ? 'Galeri' : '');
        const waktu = String(row.buktiDiambil || '').replace(/ \((EXIF|file)\)$/, '');
        let warn = '';
        const m = waktu.match(/^(\d{4}-\d{2}-\d{2})/);
        if (m && row.date) {
            const selisih = Math.abs(Math.round((new Date(m[1] + 'T00:00:00') - new Date(String(row.date) + 'T00:00:00')) / 86400000));
            if (selisih > 1) warn = `<div style="font-size:0.7rem;color:var(--color-danger);"><i class="fas fa-triangle-exclamation"></i> Foto diambil ${selisih} hari dari tanggal absensi</div>`;
        }
        if (!sumber && !waktu) return '';
        return `<div style="font-size:0.7rem;color:var(--text-muted);margin-top:3px;">${sumber}${waktu ? (sumber ? ' &middot; ' : '') + waktu : ''}</div>${warn}`;
    },

    lihatBukti(fileId) {
        const old = document.getElementById('sa-bukti-lightbox');
        if (old) old.remove();
        const ov = document.createElement('div');
        ov.id = 'sa-bukti-lightbox';
        ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:10500;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;gap:12px;';
        ov.innerHTML = `
            <img src="https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1600" alt="Bukti" style="max-width:100%;max-height:80vh;border-radius:10px;background:#fff;">
            <div style="display:flex;gap:10px;">
                <a href="${sanggahanAbsensi.buktiViewUrl(fileId)}" target="_blank" rel="noopener" style="background:#fff;color:#111;padding:8px 14px;border-radius:8px;text-decoration:none;font-size:0.85rem;font-weight:600;"><i class="fas fa-up-right-from-square"></i> Buka ukuran penuh</a>
                <button type="button" id="sa-bukti-close" style="background:rgba(255,255,255,.18);color:#fff;border:none;padding:8px 14px;border-radius:8px;cursor:pointer;font-size:0.85rem;font-weight:600;">Tutup</button>
            </div>`;
        ov.addEventListener('click', e => { if (e.target === ov || e.target.id === 'sa-bukti-close') ov.remove(); });
        document.body.appendChild(ov);
    },

    renderSanggahan() {
        const tbody = document.getElementById('surat-tugas-approval-body');
        const cardsContainer = document.getElementById('surat-tugas-approval-mobile-cards');
        const data = this.getFiltered();

        if (!tbody) return;

        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</td></tr>';
            if (cardsContainer) cardsContainer.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</div>';
            return;
        }

        tbody.innerHTML = data.map(row => {
            const status = row.status || 'pending';
            const needsAction = status === 'pending';
            return `
            <tr>
                <td>${this._chkHtml(row)}${row.userName || row.nama || '-'}${this._infoRiwayatHtml(row)}</td>
                <td>${row.date || '-'}</td>
                <td>${row.sessionLabels || '-'}</td>
                <td>${this._alasanHtml(row)}${row.keterangan || '-'}</td>
                <td>${this._buktiThumb(row)}${this._infoBuktiHtml(row)}</td>
                <td><span class="status-badge ${status}">${this._statusLabel(status)}</span></td>
                <td style="white-space:nowrap;">
                    ${needsAction ? `
                        <button class="btn-action" style="background:rgba(16,185,129,0.1);color:var(--color-success);" title="Setujui" onclick="adminSuratTugas.approveSanggahan('${row.id}')">
                            <i class="fas fa-check"></i>
                        </button>
                        <button class="btn-action" style="background:rgba(239,68,68,0.1);color:var(--color-danger);" title="Tolak" onclick="adminSuratTugas.rejectSanggahan('${row.id}')">
                            <i class="fas fa-times"></i>
                        </button>
                    ` : `<span class="status-badge ${status}">${this._statusLabel(status)}</span>`}
                </td>
            </tr>`;
        }).join('');

        this.renderMobileCardsSanggahan(data);
    },

    renderMobileCardsSanggahan(data) {
        const container = document.getElementById('surat-tugas-approval-mobile-cards');
        if (!container) return;

        if (!data || data.length === 0) {
            container.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</div>';
            return;
        }

        container.innerHTML = data.map(row => {
            const status = row.status || 'pending';
            const needsAction = status === 'pending';
            return `
            <div class="mobile-card" style="margin-bottom:16px;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;">
                    <div>
                        <div style="font-weight:600;">${this._chkHtml(row)}${row.userName || row.nama || '-'}</div>
                        <div style="font-size:0.8rem;color:var(--text-muted);">${row.date || '-'}</div>
                        ${this._infoRiwayatHtml(row)}
                    </div>
                    <span class="status-badge ${status}">${this._statusLabel(status)}</span>
                </div>
                ${this._alasanHtml(row)}
                <div style="font-size:0.85rem;margin-bottom:4px;"><strong>Sesi Bermasalah:</strong> ${row.sessionLabels || '-'}</div>
                ${row.keterangan ? `<div style="font-size:0.85rem;margin-bottom:8px;"><strong>Keterangan:</strong> ${row.keterangan}</div>` : ''}
                ${row.buktiFileId ? `<div style="margin-bottom:8px;"><div style="font-size:0.85rem;margin-bottom:4px;"><strong>Bukti:</strong></div>${this._buktiThumb(row, 120)}${this._infoBuktiHtml(row)}</div>` : ''}
                <div style="display:flex;gap:8px;margin-top:8px;">
                    ${needsAction ? `
                        <button class="btn-action" style="flex:1;background:var(--color-success);color:#fff;" onclick="adminSuratTugas.approveSanggahan('${row.id}')">
                            <i class="fas fa-check"></i> Setujui
                        </button>
                        <button class="btn-action" style="flex:1;background:var(--color-danger);color:#fff;" onclick="adminSuratTugas.rejectSanggahan('${row.id}')">
                            <i class="fas fa-times"></i> Tolak
                        </button>
                    ` : ''}
                </div>
            </div>`;
        }).join('');
    },

    async approveSanggahan(id) {
        const row = this.sanggahanRawData.find(r => String(r.id) === String(id));
        adminApprovalModal.open({
            mode: 'approve',
            title: 'Setujui Sanggahan Absensi',
            details: [
                { label: 'Karyawan', value: row?.userName || row?.nama },
                { label: 'Tanggal Absensi', value: row?.date },
                { label: 'Sesi Bermasalah', value: row?.sessionLabels },
                { label: 'Keterangan', value: row?.keterangan }
            ],
            warning: 'Sesi yang disanggah akan otomatis tercatat "Hadir (Kendala Teknis)" di Attendance.',
            confirmLabel: 'Setujui',
            onConfirm: async () => {
                const user = auth.getCurrentUser();
                const approver = { name: user?.name || '', nik: user?.nik || '' };
                try {
                    const result = await api.approveSanggahanAbsensi(id, approver);
                    if (result.success) {
                        toast.success('Sanggahan Absensi disetujui. Sesi terkait otomatis tercatat Hadir.');
                        await this.loadData();
                        this.render();
                        return true;
                    }
                    toast.error(result.error || 'Gagal menyetujui Sanggahan Absensi');
                    return false;
                } catch (e) {
                    console.error('Error approve Sanggahan Absensi:', e);
                    toast.error('Terjadi kesalahan');
                    return false;
                }
            }
        });
    },

    async rejectSanggahan(id) {
        const row = this.sanggahanRawData.find(r => String(r.id) === String(id));
        adminApprovalModal.open({
            mode: 'reject',
            title: 'Tolak Sanggahan Absensi',
            details: [
                { label: 'Karyawan', value: row?.userName || row?.nama },
                { label: 'Tanggal Absensi', value: row?.date },
                { label: 'Sesi Bermasalah', value: row?.sessionLabels },
                { label: 'Keterangan', value: row?.keterangan }
            ],
            confirmLabel: 'Tolak',
            onConfirm: async (catatan) => {
                const user = auth.getCurrentUser();
                const approver = { name: user?.name || '', nik: user?.nik || '' };
                try {
                    const result = await api.rejectSanggahanAbsensi(id, approver, catatan);
                    if (result.success) {
                        toast.success('Sanggahan Absensi ditolak.');
                        await this.loadData();
                        this.render();
                        return true;
                    }
                    toast.error(result.error || 'Gagal menolak Sanggahan Absensi');
                    return false;
                } catch (e) {
                    console.error('Error reject Sanggahan Absensi:', e);
                    toast.error('Terjadi kesalahan');
                    return false;
                }
            }
        });
    },

    // ---- SPK (Surat Perintah Kerja) - PENAMBAHAN (2026-09-09), pola persis
    // sama seperti Sanggahan Absensi di atas ----
    renderSpk() {
        const tbody = document.getElementById('surat-tugas-approval-body');
        const cardsContainer = document.getElementById('surat-tugas-approval-mobile-cards');
        const data = this.getFiltered();

        if (!tbody) return;

        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</td></tr>';
            if (cardsContainer) cardsContainer.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</div>';
            return;
        }

        tbody.innerHTML = data.map(row => {
            const status = row.status || 'pending';
            const needsAction = status === 'pending';
            return `
            <tr>
                <td>${this._chkHtml(row)}${row.userName || '-'}</td>
                <td>${row.tanggal || '-'}</td>
                <td>${row.sesiLabel || '-'}</td>
                <td>${row.keterangan || '-'}</td>
                <td><span class="status-badge ${status}">${this._statusLabel(status)}</span></td>
                <td style="white-space:nowrap;">
                    ${needsAction ? `
                        <button class="btn-action" style="background:rgba(16,185,129,0.1);color:var(--color-success);" title="Setujui" onclick="adminSuratTugas.approveSpk('${row.id}')">
                            <i class="fas fa-check"></i>
                        </button>
                        <button class="btn-action" style="background:rgba(239,68,68,0.1);color:var(--color-danger);" title="Tolak" onclick="adminSuratTugas.rejectSpk('${row.id}')">
                            <i class="fas fa-times"></i>
                        </button>
                    ` : `<span class="status-badge ${status}">${this._statusLabel(status)}</span>`}
                    ${row.fileUrl ? `<button class="btn-action view" title="Lihat Dokumen" onclick="adminSuratTugas.showDokumen('${row.fileUrl}')"><i class="fas fa-file-lines"></i></button>` : ''}
                </td>
            </tr>`;
        }).join('');

        this.renderMobileCardsSpk(data);
    },

    renderMobileCardsSpk(data) {
        const container = document.getElementById('surat-tugas-approval-mobile-cards');
        if (!container) return;

        if (!data || data.length === 0) {
            container.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</div>';
            return;
        }

        container.innerHTML = data.map(row => {
            const status = row.status || 'pending';
            const needsAction = status === 'pending';
            return `
            <div class="mobile-card" style="margin-bottom:16px;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;">
                    <div>
                        <div style="font-weight:600;">${this._chkHtml(row)}${row.userName || '-'}</div>
                        <div style="font-size:0.8rem;color:var(--text-muted);">${row.tanggal || '-'}</div>
                    </div>
                    <span class="status-badge ${status}">${this._statusLabel(status)}</span>
                </div>
                <div style="font-size:0.85rem;margin-bottom:4px;"><strong>Sesi Digantikan:</strong> ${row.sesiLabel || '-'}</div>
                ${row.keterangan ? `<div style="font-size:0.85rem;margin-bottom:8px;"><strong>Keterangan:</strong> ${row.keterangan}</div>` : ''}
                <div style="display:flex;gap:8px;margin-top:8px;">
                    ${needsAction ? `
                        <button class="btn-action" style="flex:1;background:var(--color-success);color:#fff;" onclick="adminSuratTugas.approveSpk('${row.id}')">
                            <i class="fas fa-check"></i> Setujui
                        </button>
                        <button class="btn-action" style="flex:1;background:var(--color-danger);color:#fff;" onclick="adminSuratTugas.rejectSpk('${row.id}')">
                            <i class="fas fa-times"></i> Tolak
                        </button>
                    ` : ''}
                    ${row.fileUrl ? `<button class="btn-action" style="flex:1;background:var(--bg-secondary);border:1px solid var(--border-color);" onclick="adminSuratTugas.showDokumen('${row.fileUrl}')"><i class="fas fa-file-lines"></i> Dokumen</button>` : ''}
                </div>
            </div>`;
        }).join('');
    },

    async approveSpk(id) {
        const row = this.spkRawData.find(r => String(r.id) === String(id));
        adminApprovalModal.open({
            mode: 'approve',
            title: 'Setujui SPK',
            details: [
                { label: 'Karyawan', value: row?.userName },
                { label: 'Tanggal', value: row?.tanggal },
                { label: 'Sesi Digantikan', value: row?.sesiLabel },
                { label: 'Keterangan', value: row?.keterangan }
            ],
            warning: 'Sesi yang dipilih akan otomatis tercatat "SPK" di absensi karyawan.',
            confirmLabel: 'Setujui',
            onConfirm: async () => {
                const user = auth.getCurrentUser();
                const approver = { name: user?.name || '', nik: user?.nik || '' };
                try {
                    const result = await api.approveSpk(id, approver);
                    if (result.success) {
                        toast.success('SPK disetujui. Sesi terkait otomatis tercatat SPK.');
                        await this.loadData();
                        this.render();
                        return true;
                    }
                    toast.error(result.error || 'Gagal menyetujui SPK');
                    return false;
                } catch (e) {
                    console.error('Error approve SPK:', e);
                    toast.error('Terjadi kesalahan');
                    return false;
                }
            }
        });
    },

    async rejectSpk(id) {
        const row = this.spkRawData.find(r => String(r.id) === String(id));
        adminApprovalModal.open({
            mode: 'reject',
            title: 'Tolak SPK',
            details: [
                { label: 'Karyawan', value: row?.userName },
                { label: 'Tanggal', value: row?.tanggal },
                { label: 'Sesi Digantikan', value: row?.sesiLabel },
                { label: 'Keterangan', value: row?.keterangan }
            ],
            confirmLabel: 'Tolak',
            onConfirm: async (catatan) => {
                const user = auth.getCurrentUser();
                const approver = { name: user?.name || '', nik: user?.nik || '' };
                try {
                    const result = await api.rejectSpk(id, approver, catatan);
                    if (result.success) {
                        toast.success('SPK ditolak.');
                        await this.loadData();
                        this.render();
                        return true;
                    }
                    toast.error(result.error || 'Gagal menolak SPK');
                    return false;
                } catch (e) {
                    console.error('Error reject SPK:', e);
                    toast.error('Terjadi kesalahan');
                    return false;
                }
            }
        });
    }
};

window.initSuratTugasApproval = () => { adminSuratTugas.init(); };
window.adminSuratTugas = adminSuratTugas;

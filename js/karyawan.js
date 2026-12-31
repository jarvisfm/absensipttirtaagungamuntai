/**
 * Portal Karyawan - Data Karyawan
 * PT. Tirta Agung Amuntai
 */

const karyawanManager = {
    karyawanList: [],
    editingId: null,
    anakCount: 0,
    riwayatPendidikanKaryawan: [],
    riwayatKgbKaryawan: [],
    riwayatGolonganKaryawan: [],
    riwayatKaryawanKaryawan: [],
    riwayatMutasiKaryawan: [],

    async init() {
        if (!auth.isAdmin() && !auth.hasSharedMenu('karyawan')) {
            router.navigate('admin-dashboard');
            return;
        }
        await this.loadKaryawan();
        this.bindEvents();
    },

    async loadKaryawan() {
        try {
            const result = await api.getKaryawanList();
            this.karyawanList = result.data || [];
            this._populateUnitWilayahFilterOptions();
            this.renderTable();
        } catch (e) {
            console.error('Error loading karyawan:', e);
            toast.error('Gagal memuat data karyawan');
        }
    },

    // [TAMBAHAN] Isi opsi filter "Unit Wilayah" secara dinamis dari data
    // karyawan yang ada (sama seperti pola pengisian filter "Bagian" di
    // admin-reports.js) - supaya daftarnya otomatis sinkron dengan Unit
    // Wilayah/Unit Jaga yang benar-benar dipakai, tanpa hardcode di sini.
    _populateUnitWilayahFilterOptions() {
        const select = document.getElementById('karyawan-unit-filter');
        if (!select) return;
        const currentValue = select.value;
        const existingValues = Array.from(select.options).map(o => o.value);
        const uniqueUnits = [...new Set(this.karyawanList
            .map(p => p.unitWilayah)
            .filter(u => u && u.trim()))].sort();
        uniqueUnits.forEach(u => {
            if (!existingValues.includes(u)) {
                const opt = document.createElement('option');
                opt.value = u;
                opt.textContent = u;
                select.appendChild(opt);
            }
        });
        select.value = currentValue;
    },

    bindEvents() {
        document.getElementById('btn-add-karyawan')?.addEventListener('click', () => this.openModal());
        document.getElementById('btn-export-karyawan')?.addEventListener('click', () => this.exportExcel());

        document.getElementById('karyawan-search')?.addEventListener('input', () => this.renderTable());
        document.getElementById('karyawan-status-filter')?.addEventListener('change', () => this.renderTable());
        document.getElementById('karyawan-jenis-filter')?.addEventListener('change', () => this.renderTable());
        document.getElementById('karyawan-role-filter')?.addEventListener('change', () => this.renderTable());
        document.getElementById('karyawan-unit-filter')?.addEventListener('change', () => this.renderTable());
    },

    // ========== EXPORT EXCEL (Data Karyawan) ==========
    // Isi: Profil, Kekaryawanan (hanya yang tampil di user), Keluarga dan
    // Pendidikan. Data akun (username/password) TIDAK diekspor.
    // Mengikuti filter/pencarian yang sedang aktif di tabel.
    _ensureXlsxLib() {
        if (typeof XLSX !== 'undefined') return Promise.resolve();
        if (this._xlsxLoadPromise) return this._xlsxLoadPromise;
        this._xlsxLoadPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
            script.onload = () => resolve();
            script.onerror = () => { this._xlsxLoadPromise = null; reject(new Error('Gagal memuat pustaka pembuat Excel.')); };
            document.head.appendChild(script);
        });
        return this._xlsxLoadPromise;
    },

    async exportExcel() {
        const btn = document.getElementById('btn-export-karyawan');
        const label = btn ? btn.querySelector('span') : null;
        const labelAsli = label ? label.textContent : '';
        if (btn) { btn.disabled = true; if (label) label.textContent = 'Menyiapkan...'; }
        try {
            const rows = this.getFiltered();
            if (!rows.length) {
                if (window.toast) toast.show('Tidak ada data karyawan untuk diekspor', 'warning');
                return;
            }
            const [, extra] = await Promise.all([this._ensureXlsxLib(), api.getExportKaryawanLengkap()]);
            if (!extra || !extra.success) throw new Error((extra && extra.error) || 'Gagal mengambil data keluarga & pendidikan');

            const keluargaMap = {}, pendidikanMap = {};
            (extra.data.keluarga || []).forEach(k => { (keluargaMap[k.karyawanId] = keluargaMap[k.karyawanId] || []).push(k); });
            (extra.data.pendidikan || []).forEach(r => { (pendidikanMap[r.userId] = pendidikanMap[r.userId] || []).push(r); });
            const urutJenjang = { 'SD': 1, 'SMP': 2, 'SLTP': 2, 'SMA': 3, 'SLTA': 3, 'SMK': 4, 'STM': 5, 'D3': 6, 'D4': 7, 'S1': 8, 'S2': 9, 'S3': 10 };

            const statusLabel = { AKTIF: 'Aktif', PENSIUN: 'Pensiun', NONAKTIF: 'Non Aktif' };
            const roleLabel = { staff: 'Staff', asmen: 'Asmen', manajer: 'Manajer', direktur: 'Direktur' };
            // Tanggal ISO (yyyy-mm-dd) -> dd/mm/yyyy; nilai lain dibiarkan apa adanya
            const tgl = v => /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? this._formatTanggalID(String(v).slice(0, 10)) : (v || '');
            // Field angka panjang (NIK, KTP, NPWP, no. telp) dipaksa jadi teks supaya tidak jadi 1.23E+15
            const txt = v => (v === null || v === undefined) ? '' : String(v);

            const sheetKaryawan = rows.map((p, i) => {
                const kel = keluargaMap[String(p.id)] || [];
                const pasangan = kel.find(k => k.tipe === 'pasangan');
                const ayah = kel.find(k => k.tipe === 'ayah');
                const ibu = kel.find(k => k.tipe === 'ibu');
                const anak = kel.filter(k => k.tipe === 'anak');
                return {
                    'No': i + 1,
                    // --- Profil ---
                    'NIK': txt(p.nik),
                    'Nama': txt(p.nama),
                    'Jenis Kelamin': txt(p.jenisKelamin),
                    'Status Pernikahan': txt(p.statusPernikahan),
                    'Tempat Lahir': txt(p.tempatLahir),
                    'Tanggal Lahir': tgl(p.tanggalLahir),
                    'Golongan Darah': txt(p.golonganDarah),
                    'No. Telepon': txt(p.noTelp),
                    'NPWP': txt(p.npwp),
                    'No. KTP': txt(p.ktp),
                    'BPJS Kesehatan': txt(p.bpjsKesehatan),
                    'BPJS Ketenagakerjaan': txt(p.bpjsKetenagakerjaan),
                    'Dapenma': txt(p.dapenma),
                    'SIM Kendaraan': txt(p.simKendaraan),
                    'Email': txt(p.email),
                    'Agama': txt(p.agama),
                    'Alamat Rumah': txt(p.alamatRumah),
                    // --- Kekaryawanan ---
                    'Status Pekerjaan': txt(p.statusPekerjaan),
                    'Status Karyawan': statusLabel[String(p.statusKaryawan || 'AKTIF').toUpperCase()] || txt(p.statusKaryawan),
                    'Pendidikan': txt(p.pendidikan),
                    'Jabatan': txt(p.jabatan),
                    'Unit Wilayah': txt(p.unitWilayah),
                    'Bagian': txt(p.bagian),
                    'Role': roleLabel[String(p.role || 'staff').toLowerCase()] || txt(p.role),
                    'Sub Bidang / Seksi': txt(p.subBidang),
                    'Pangkat': txt(p.pangkat),
                    'Golongan': txt(p.golongan),
                    'Terhitung Mulai': tgl(p.terhitungMulai),
                    'Masa Kerja': txt(p.masaKerja),
                    'Tahun Pensiun': txt(p.tahunPensiun),
                    'Jenis Jadwal': txt(p.shift),
                    // --- Keluarga ---
                    'Nama Pasangan': txt(pasangan && pasangan.nama),
                    'Nama Ayah': txt(ayah && ayah.nama),
                    'Nama Ibu': txt(ibu && ibu.nama),
                    'Jumlah Anak': anak.length,
                    'Nama Anak': anak.map((a, n) => (n + 1) + '. ' + (a.nama || '')).join('; ')
                };
            });

            const sheetPendidikan = [];
            rows.forEach(p => {
                const list = (pendidikanMap[String(p.id)] || []).slice().sort((a, b) =>
                    (urutJenjang[String(a.jenjang).toUpperCase()] || 99) - (urutJenjang[String(b.jenjang).toUpperCase()] || 99));
                list.forEach(r => {
                    sheetPendidikan.push({
                        'No': sheetPendidikan.length + 1,
                        'NIK': txt(p.nik),
                        'Nama': txt(p.nama),
                        'Jenjang': txt(r.jenjang),
                        'Jurusan': txt(r.jurusan),
                        'Nama Sekolah / Institusi': txt(r.namaSekolah),
                        'Nomor Ijazah': txt(r.nomorIjazah),
                        'Tahun Lulus': txt(r.tahunLulus),
                        'Tanggal Lulus': tgl(r.tanggalLulus),
                        'Gelar Depan': txt(r.gelarDepan),
                        'Gelar Belakang': txt(r.gelarBelakang)
                    });
                });
            });

            const buatSheet = (data, kolomKosong) => {
                const ws = data.length ? XLSX.utils.json_to_sheet(data) : XLSX.utils.aoa_to_sheet([kolomKosong]);
                const headers = data.length ? Object.keys(data[0]) : kolomKosong;
                ws['!cols'] = headers.map(h => {
                    let w = String(h).length;
                    data.forEach(r => { w = Math.max(w, String(r[h] == null ? '' : r[h]).length); });
                    return { wch: Math.min(Math.max(w + 2, 6), 45) };
                });
                return ws;
            };

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, buatSheet(sheetKaryawan, ['No', 'NIK', 'Nama']), 'Data Karyawan');
            XLSX.utils.book_append_sheet(wb, buatSheet(sheetPendidikan,
                ['No', 'NIK', 'Nama', 'Jenjang', 'Jurusan', 'Nama Sekolah / Institusi', 'Nomor Ijazah', 'Tahun Lulus', 'Tanggal Lulus', 'Gelar Depan', 'Gelar Belakang']), 'Riwayat Pendidikan');

            const d = new Date();
            const pad = n => String(n).padStart(2, '0');
            XLSX.writeFile(wb, `Data_Karyawan_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.xlsx`);
            if (window.toast) toast.show(`${rows.length} karyawan berhasil diekspor`, 'success');
        } catch (e) {
            console.error('Export karyawan gagal:', e);
            if (window.toast) toast.show(e.message || 'Gagal export Excel', 'error');
        } finally {
            if (btn) { btn.disabled = false; if (label) label.textContent = labelAsli; }
        }
    },

    getFiltered() {
        const search = (document.getElementById('karyawan-search')?.value || '').toLowerCase();
        const status = document.getElementById('karyawan-status-filter')?.value || '';
        const jenis  = document.getElementById('karyawan-jenis-filter')?.value || '';
        const role   = document.getElementById('karyawan-role-filter')?.value || '';
        const unit   = document.getElementById('karyawan-unit-filter')?.value || '';

        return this.karyawanList.filter(p => {
            const matchSearch = !search ||
                (p.nama || '').toLowerCase().includes(search) ||
                (p.nik  || '').toLowerCase().includes(search);
            const matchStatus = !status || String(p.statusKaryawan).toUpperCase() === status;
            const matchJenis  = !jenis  || p.statusPekerjaan === jenis;
            const matchRole   = !role   || String(p.role || 'staff').toLowerCase() === role;
            const matchUnit   = !unit   || p.unitWilayah === unit;
            return matchSearch && matchStatus && matchJenis && matchRole && matchUnit;
        });
    },

    renderTable() {
        const tbody = document.getElementById('karyawan-table-body');
        if (!tbody) return;

        const data = this.getFiltered();

        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2rem;">Belum ada data karyawan</td></tr>';
            return;
        }

        const colors = ['#F59E0B','#3B82F6','#10B981','#EF4444','#8B5CF6'];

        tbody.innerHTML = data.map((p, idx) => {
            const initials = (p.nama || 'P').split(' ').map(w => w[0]).join('').substring(0,2).toUpperCase();
            const color    = colors[(p.nama || '').charCodeAt(0) % colors.length];

            const fotoHtml = p.foto
                ? `<img src="${p.foto}" style="width:36px;height:36px;border-radius:50%;object-fit:cover;">`
                : `<div style="width:36px;height:36px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:0.75rem;">${initials}</div>`;



            const statusColor = p.statusKaryawan === 'AKTIF' ? 'success' : 'warning';

            return `
                <tr>
                    <td style="padding:10px 12px;">${idx + 1}</td>
                    <td style="padding:10px 12px;cursor:pointer;" onclick="karyawanManager.openModal('${p.id}')" title="Klik untuk edit">${fotoHtml}</td>
                    <td style="padding:10px 12px;font-size:0.82rem;">${p.nik || '-'}</td>
                    <td style="padding:10px 12px;font-weight:500;cursor:pointer;" onclick="karyawanManager.openModal('${p.id}')" title="Klik untuk edit">${p.nama || '-'}</td>
                    <td style="padding:10px 12px;font-size:0.85rem;">${p.jabatan || '-'}</td>
                    <td style="padding:10px 12px;font-size:0.85rem;">${p.unitWilayah || '-'}</td>
                    <td style="padding:10px 12px;">
                        <span class="badge-status ${statusColor}">${p.statusKaryawan || '-'}</span>
                    </td>
                    <td style="padding:10px 12px;">
                        <button onclick="karyawanManager.viewDetail('${p.id}')" style="background:#3B82F6;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;margin-right:4px;font-size:0.75rem;"><i class="fas fa-eye"></i></button>
                        <button onclick="karyawanManager.openModal('${p.id}')" style="background:#F59E0B;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;margin-right:4px;font-size:0.75rem;"><i class="fas fa-edit"></i></button>
                        <button onclick="karyawanManager.deleteKaryawan('${p.id}')" style="background:#EF4444;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:0.75rem;"><i class="fas fa-trash"></i></button>
                    </td>
                </tr>
            `;
        }).join('');
    },

    switchTab(tab) {
        ['profil','kekaryawanan','keluarga','akun','pendidikan','kgb','golongan','mutasi','riwayatkaryawan'].forEach(t => {
            const content = document.getElementById(`tabcontent-${t}`);
            const btn     = document.getElementById(`tab-${t}`);
            if (content) content.style.display = t === tab ? 'block' : 'none';
            if (btn) {
                btn.style.color       = t === tab ? 'var(--color-primary)' : 'var(--text-muted)';
                btn.style.fontWeight  = t === tab ? '600' : '500';
                btn.style.borderBottom = t === tab ? '2px solid var(--color-primary)' : '2px solid transparent';
            }
        });
    },

    openModal(id = null) {
        this.editingId = id;
        this.anakCount = 0;
        document.getElementById('modal-karyawan-title').textContent = id ? 'Edit Karyawan' : 'Tambah Karyawan';
        this.resetForm();
        this.switchTab('profil');
        this._populateApproverDropdown(id);
        // PENAMBAHAN (2026-09-08): dropdown Manajer Mengetahui Jadwal Jaga
        // Operator tidak bergantung Bagian, jadi cukup diisi sekali di sini
        // (opsi terpilihnya, kalau Edit, di-set ulang di loadDetailForEdit()
        // di bawah begitu data lama selesai dimuat).
        this._populateJjoManajerDropdown(id, '');
        // Karyawan baru: belum ada Bagian dipilih, jadi dropdown Asmen
        // kosong dulu - terisi begitu admin pilih Bagian (lihat
        // onBagianChange()). loadDetailForEdit() di bawah akan mengisinya
        // ulang untuk kasus Edit Karyawan.
        if (!id) this._populateAsmenDropdown('', '');

        // Tab Pendidikan & Riwayat Mutasi butuh id karyawan yang sudah
        // tersimpan (baru bisa ditautkan ke karyawannya). Kalau ini
        // "Tambah Karyawan" baru (id belum ada), tampilkan pesan supaya
        // simpan dulu, dan jangan tampilkan list/form riwayat siapa pun.
        this.riwayatPendidikanKaryawan = [];
        this.riwayatKgbKaryawan = [];
        this.riwayatGolonganKaryawan = [];
        this.riwayatMutasiKaryawan = [];
        this.riwayatKaryawanKaryawan = [];
        this.renderRiwayatPendidikanAdmin();
        this.renderRiwayatKgbAdmin();
        this.renderRiwayatGolonganAdmin();
        this.renderRiwayatMutasiAdmin();
        this.renderRiwayatKaryawanAdmin();

        const pdkBlocked = document.getElementById('k-pendidikan-blocked');
        const pdkContent = document.getElementById('k-pendidikan-content');
        const kgbBlocked = document.getElementById('k-kgb-blocked');
        const kgbContent = document.getElementById('k-kgb-content');
        const golBlocked = document.getElementById('k-golongan-blocked');
        const golContent = document.getElementById('k-golongan-content');
        const mtsBlocked = document.getElementById('k-mutasi-blocked');
        const mtsContent = document.getElementById('k-mutasi-content');
        const rkBlocked = document.getElementById('k-riwayatkaryawan-blocked');
        const rkContent = document.getElementById('k-riwayatkaryawan-content');
        if (pdkBlocked) pdkBlocked.style.display = id ? 'none' : 'block';
        if (pdkContent) pdkContent.style.display = id ? 'block' : 'none';
        if (kgbBlocked) kgbBlocked.style.display = id ? 'none' : 'block';
        if (kgbContent) kgbContent.style.display = id ? 'block' : 'none';
        if (golBlocked) golBlocked.style.display = id ? 'none' : 'block';
        if (golContent) golContent.style.display = id ? 'block' : 'none';
        if (mtsBlocked) mtsBlocked.style.display = id ? 'none' : 'block';
        if (mtsContent) mtsContent.style.display = id ? 'block' : 'none';
        if (rkBlocked) rkBlocked.style.display = id ? 'none' : 'block';
        if (rkContent) rkContent.style.display = id ? 'block' : 'none';

        if (id) {
            // FIX: loadDetailForEdit() di bawah ini ASYNC (menunggu respons
            // server) tapi tombol "Simpan" tidak pernah dikunci selama itu -
            // kalau admin sempat klik Simpan SEBELUM data lama selesai
            // dimuat ke form, field yang belum sempat terisi (termasuk
            // Username) masih kosong dari resetForm() di atas, dan nilai
            // kosong itu ikut tersimpan menimpa data lama (lihat juga
            // guard username di updateKaryawanData, Karyawan.gs). Kunci
            // tombol Simpan dulu selama proses muat data, baru dibuka lagi
            // setelah selesai (lihat blok finally di loadDetailForEdit).
            const saveBtn = document.getElementById('btn-save-karyawan');
            if (saveBtn) { saveBtn.disabled = true; saveBtn.dataset.origText = saveBtn.innerHTML; saveBtn.innerHTML = 'Memuat data...'; }
            this.loadDetailForEdit(id);
            this.loadRiwayatPendidikanAdmin(id);
            this.loadRiwayatKgbAdmin(id);
            this.loadRiwayatGolonganAdmin(id);
            this.loadRiwayatMutasiAdmin(id);
            this.loadRiwayatKaryawanAdmin(id);
        } else if (window.populateJenisJadwalSelect) {
            // Tambah Karyawan baru - isi dropdown Jenis Jadwal dari
            // konfigurasi terkini juga (loadDetailForEdit tidak dipanggil
            // di jalur ini karena belum ada id).
            populateJenisJadwalSelect('p-shift');
        }

        document.getElementById('modal-karyawan').style.display = 'flex';
    },

    // Unit Wilayah & Unit Jaga cuma menyimpan 1 nilai yang sama
    // ("unitWilayah") - jadi begitu salah satu diisi, yang lain WAJIB
    // dikosongkan supaya tidak ambigu field mana yang dipakai saat simpan
    // (lihat collectFormData-nya, sekitar baris 611 sebelum perubahan ini).
    onUnitWilayahChange() {
        const val = document.getElementById('p-unitWilayah')?.value || '';
        if (val) {
            const unitJagaEl = document.getElementById('p-unitJaga');
            if (unitJagaEl) unitJagaEl.value = '';
        }
    },

    onUnitJagaChange() {
        const val = document.getElementById('p-unitJaga')?.value || '';
        if (val) {
            const unitWilayahEl = document.getElementById('p-unitWilayah');
            if (unitWilayahEl) unitWilayahEl.value = '';
        }
    },

    /**
     * Isi dropdown "Approver Absen Luar Radius" mengikuti JENJANG STRUKTURAL
     * karyawan yang sedang diedit (bukan lagi daftar SEMUA karyawan bebas
     * dipilih admin seperti sebelumnya):
     *   Staff   -> hanya tampil Asmen di bagian yang sama
     *   Asmen   -> hanya tampil Manajer di bagian yang sama
     *   Manajer -> hanya tampil Direktur (level direksi, cuma meninjau -
     *              bukan approve per-bagian, jadi tidak difilter per bagian)
     *   Direktur -> tidak ada approver di atasnya (level tertinggi)
     * Dipanggil ulang tiap kali Role atau Bagian di form berubah (lihat
     * onRoleChange()/onBagianChange() di bawah), dan sekali lagi setelah
     * data karyawan lama selesai dimuat di loadDetailForEdit().
     */
    async _populateApproverDropdown(excludeId, selectedId) {
        const select = document.getElementById('p-locationExemptApproverId');
        if (!select) return;

        const role   = document.getElementById('p-role')?.value || 'staff';
        const bagian = document.getElementById('p-bagian')?.value || '';

        if (role === 'direktur') {
            select.innerHTML = '<option value="">-- Direktur: tidak perlu approver --</option>';
            return;
        }
        if (role !== 'manajer' && !bagian) {
            // Manajer -> Direktur company-wide, tidak butuh Bagian dulu.
            // Staff/Asmen tetap butuh Bagian dulu supaya tahu Asmen/Manajer
            // bagian mana yang harus tampil (sama seperti pola Asmen
            // Penyetuju Izin/Cuti di _populateAsmenDropdown()).
            select.innerHTML = '<option value="">-- Pilih Bagian dahulu --</option>';
            return;
        }

        const roleLabel = role === 'manajer' ? 'Direktur' : (role === 'asmen' ? 'Manajer' : 'Asmen');
        select.innerHTML = '<option value="">Memuat...</option>';
        try {
            const result = await api.getApproverCandidates(role, bagian);
            const list = (result.data || []).filter(k => String(k.id) !== String(excludeId));
            select.innerHTML = list.length
                ? '<option value="">-- Pilih ' + roleLabel + ' --</option>' +
                  list.map(k => `<option value="${k.id}">${this._esc(k.nama)}${k.jabatan ? ' - ' + this._esc(k.jabatan) : ''}</option>`).join('')
                : `<option value="">Tidak ada ${roleLabel} untuk bagian ini</option>`;
            if (selectedId) select.value = selectedId;
        } catch (error) {
            console.error('Gagal memuat daftar approver:', error);
            select.innerHTML = '<option value="">Gagal memuat daftar approver</option>';
        }
    },

    /**
     * Isi dropdown "Asmen Penyetuju Izin/Cuti" berdasarkan Bagian yang
     * sedang dipilih di form (sama sumber datanya dengan yang dulu dipakai
     * staff sendiri di form Izin/Cuti - api.getAsmenByBagian - cuma sekarang
     * yang mengatur Admin lewat Edit Karyawan, bukan staff tiap kali
     * mengajukan).
     */
    async _populateAsmenDropdown(bagian, selectedId) {
        const select = document.getElementById('p-asmenPenyetujuId');
        if (!select) return;

        if (!bagian) {
            select.innerHTML = '<option value="">-- Pilih Bagian dahulu --</option>';
            return;
        }

        select.innerHTML = '<option value="">Memuat...</option>';
        try {
            const result = await api.getAsmenByBagian(bagian);
            const list = result.data || [];
            select.innerHTML = list.length
                ? '<option value="">-- Pilih Asmen --</option>' +
                  list.map(a => `<option value="${a.id}">${this._esc(a.nama)}</option>`).join('')
                : '<option value="">Tidak ada Asmen untuk bagian ini</option>';
            if (selectedId) select.value = selectedId;
        } catch (error) {
            console.error('Gagal memuat daftar Asmen:', error);
            select.innerHTML = '<option value="">Gagal memuat daftar Asmen</option>';
        }
    },

    /**
     * PENAMBAHAN (2026-09-08): Isi dropdown "Manajer Mengetahui Jadwal Jaga
     * Operator" - dipakai halaman Jadwal Jaga Operator (js/jadwal-jaga-operator.js)
     * untuk otomatis mengisi kolom TTD "Diketahui Oleh" saat Cetak, supaya
     * admin TIDAK perlu memilih nama apa pun lagi tiap kali mencetak - cukup
     * diatur SEKALI di sini lewat Edit Karyawan.
     *
     * SENGAJA menampilkan SEMUA Manajer AKTIF lintas Bagian (BUKAN cuma
     * Bagian yang sama seperti dropdown Asmen Penyetuju Izin/Cuti di atas) -
     * Manajer yang mengetahui jadwal jaga operator suatu unit tidak harus
     * sebidang dengan Asmen pemegang jadwalnya. Sumber datanya cukup
     * this.karyawanList yang sudah dimuat di awal (lihat init()), tidak
     * perlu panggilan API baru.
     */
    _populateJjoManajerDropdown(excludeId, selectedId) {
        const select = document.getElementById('p-jjoManajerId');
        if (!select) return;

        const list = (this.karyawanList || [])
            .filter(k => String(k.role || '').toLowerCase() === 'manajer'
                && String(k.statusKaryawan || '').toUpperCase() === 'AKTIF'
                && String(k.id) !== String(excludeId))
            .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || '')));

        select.innerHTML = list.length
            ? '<option value="">-- Tidak Ada --</option>' +
              list.map(k => `<option value="${k.id}">${this._esc(k.nama)}${k.jabatan ? ' - ' + this._esc(k.jabatan) : ''}</option>`).join('')
            : '<option value="">Belum ada data Manajer AKTIF</option>';

        if (selectedId) select.value = selectedId;
    },

    // Dipanggil dari onchange select #p-bagian - muat ulang daftar Asmen
    // sesuai Bagian yang baru dipilih (tanpa nilai terpilih, karena Bagian
    // berubah berarti Asmen lama kemungkinan sudah tidak relevan).
    onBagianChange() {
        const bagian = document.getElementById('p-bagian')?.value || '';
        if (window.SubBidang) SubBidang.onBagianChange(document.getElementById('p-subBidang'), document.getElementById('p-subBidang-list'), bagian);
        this._populateAsmenDropdown(bagian, '');
        // NEW: Approver Absen Luar Radius juga mengikuti Bagian (untuk
        // Staff/Asmen) - muat ulang juga tiap kali Bagian berubah, sama
        // seperti Asmen Penyetuju di atas.
        this._populateApproverDropdown(this.editingId, '');
    },

    // NEW: dipanggil dari onchange select #p-role - Approver Absen Luar
    // Radius bergantung pada Role (jenjangnya beda tiap Role, lihat
    // _populateApproverDropdown()), jadi muat ulang tiap kali Role berubah.
    onRoleChange() {
        this._populateApproverDropdown(this.editingId, '');
    },

    async loadDetailForEdit(id) {
        const saveBtn = document.getElementById('btn-save-karyawan');
        try {
            const result = await api.getKaryawanDetail(id);
            if (!result.success) return;
            const p = result.data;

            // Tab Profil
            document.getElementById('karyawan-id').value        = p.id || '';
            document.getElementById('p-nik').value             = p.nik || '';
            document.getElementById('p-nama').value            = p.nama || '';
            document.getElementById('p-jenisKelamin').value    = p.jenisKelamin || '';
            document.getElementById('p-statusPernikahan').value = p.statusPernikahan || '';
            document.getElementById('p-tempatLahir').value     = p.tempatLahir || '';
            document.getElementById('p-tanggalLahir').value    = p.tanggalLahir || '';
            document.getElementById('p-golonganDarah').value   = p.golonganDarah || '';
            document.getElementById('p-noTelp').value          = p.noTelp || '';
            document.getElementById('p-npwp').value            = p.npwp || '';
            document.getElementById('p-ktp').value             = p.ktp || '';
            // [TAMBAHAN 2026-11-26] BPJS, Dapenma, SIM Kendaraan (SIM disimpan sebagai teks dipisah koma)
            document.getElementById('p-bpjsKesehatan').value       = p.bpjsKesehatan || '';
            document.getElementById('p-bpjsKetenagakerjaan').value = p.bpjsKetenagakerjaan || '';
            document.getElementById('p-dapenma').value             = p.dapenma || '';
            const simTerpilihP = String(p.simKendaraan || '').split(',').map(s => s.trim()).filter(Boolean);
            document.querySelectorAll('#p-simKendaraan .sim-cb').forEach(cb => { cb.checked = simTerpilihP.includes(cb.value); });
            document.getElementById('p-email').value           = p.email || '';
            document.getElementById('p-agama').value           = p.agama || '';
            document.getElementById('p-alamatRumah').value     = p.alamatRumah || '';

            // Foto
            if (p.foto) {
                document.getElementById('foto-preview').src          = p.foto;
                document.getElementById('foto-preview').style.display = 'block';
                document.getElementById('foto-placeholder').style.display = 'none';
            }

            // Tab Kekaryawanan
            document.getElementById('p-statusPekerjaan').value = p.statusPekerjaan || 'Karyawan Tetap';
            document.getElementById('p-statusKaryawan').value  = p.statusKaryawan || 'AKTIF';

            document.getElementById('p-pendidikan').value      = p.pendidikan || '';
            document.getElementById('p-jabatan').value         = p.jabatan || '';
            // Unit Wilayah & Unit Jaga - SECARA DATA cuma 1 field ("unitWilayah"),
            // dipisah jadi 2 dropdown di form ini saja supaya SATPAM/TRD tidak
            // tercampur di daftar Unit Wilayah (lihat onUnitWilayahChange()/
            // onUnitJagaChange() di bawah). Yang mana yang ke-isi tergantung
            // nilai unitWilayah yang tersimpan.
            // "TRD" (tanpa cabang) SENGAJA masih disertakan di sini walau
            // opsinya sudah tidak ada lagi di dropdown Unit Jaga (diganti 4
            // cabang) - supaya karyawan TRD LAMA yang datanya masih persis
            // "TRD" (belum sempat diarahkan ke salah satu cabang) tetap
            // kebaca sebagai Unit Jaga (bukan nyasar ke dropdown Unit
            // Wilayah), walau dropdown-nya akan tampil kosong sampai admin
            // memilih cabang yang benar & menyimpan ulang.
            const unitJagaValues = ['SATPAM', 'TRD', 'TRD - BNA Amuntai', 'TRD - Cabang I', 'TRD - Cabang II', 'TRD - Cabang III'];
            document.getElementById('p-unitWilayah').value = unitJagaValues.includes(p.unitWilayah) ? '' : (p.unitWilayah || '');
            document.getElementById('p-unitJaga').value    = unitJagaValues.includes(p.unitWilayah) ? p.unitWilayah : '';
            document.getElementById('p-bagian').value          = p.bagian || '';
            document.getElementById('p-subBidang').value       = p.subBidang || '';
            if (window.SubBidang) SubBidang.fillList(document.getElementById('p-subBidang-list'), p.bagian);
            document.getElementById('p-role').value            = p.role || 'staff';
            document.getElementById('p-pangkat').value         = p.pangkat || '';
            document.getElementById('p-golongan').value        = p.golongan || '';
            document.getElementById('p-terhitungMulai').value  = p.terhitungMulai || '';
            this.autoHitungMasaKerja();
            document.getElementById('p-tahunPensiun').value    = p.tahunPensiun || '';
            // Isi dropdown Jenis Jadwal dari konfigurasi terkini (halaman Jadwal Shift)
            if (window.populateJenisJadwalSelect) {
                await populateJenisJadwalSelect('p-shift', p.shift || 'Reguler (Sen-Kam)');
            } else {
                document.getElementById('p-shift').value = p.shift || 'Reguler (Sen-Kam)';
            }
            // Approver Absen Luar Radius - sekarang otomatis mengikuti
            // jenjang Role & Bagian karyawan ini (lihat _populateApproverDropdown()),
            // bukan lagi di-set langsung dari daftar SEMUA karyawan seperti
            // sebelumnya. Role & Bagian sudah di-set ke form di atas, jadi
            // dropdown ini bisa langsung dimuat ulang dengan nilai yang benar.
            await this._populateApproverDropdown(id, p.locationExemptApproverId || '');
            // Asmen Penyetuju Izin/Cuti - daftarnya tergantung Bagian, jadi
            // dimuat ulang (async) dengan bagian karyawan ini, lalu di-set
            // ke nilai yang sudah tersimpan.
            await this._populateAsmenDropdown(p.bagian || '', p.asmenPenyetujuId || '');
            const opScheduleEl = document.getElementById('p-operatorScheduleUnit');
            if (opScheduleEl) {
                // Disimpan sebagai teks dipisah koma (mis. "SPAM Alabio,SPAM Banjang")
                // - dipecah lagi di sini supaya tiap unit yang cocok otomatis
                // ke-centang di checklist-nya (dulu <select multiple>, sekarang
                // checkbox biasa - format data TIDAK berubah).
                const selectedUnits = String(p.operatorScheduleUnit || '').split(',').map(s => s.trim()).filter(Boolean);
                opScheduleEl.querySelectorAll('.op-schedule-unit-checkbox').forEach(cb => {
                    cb.checked = selectedUnits.includes(cb.value);
                });
            }
            // Menu Admin yang dibagikan ke karyawan ini (disimpan sebagai teks
            // dipisah koma, mis. "attendance-reports,leave-reports") - centang
            // lagi checklist-nya sesuai data tersimpan.
            const pengadaanEl = document.getElementById('p-pejabatPengadaan');
            if (pengadaanEl) pengadaanEl.checked = ['1', 'true', 'ya'].includes(String(p.pejabatPengadaan || '').toLowerCase());
            const sharedMenusEl = document.getElementById('p-sharedAdminMenus');
            if (sharedMenusEl) {
                const sharedMenus = String(p.sharedAdminMenus || '').split(',').map(s => s.trim()).filter(Boolean);
                sharedMenusEl.querySelectorAll('.shared-admin-menu-checkbox').forEach(cb => {
                    cb.checked = sharedMenus.includes(cb.value);
                });
            }
            // PENAMBAHAN (2026-09-08): set ulang pilihan Manajer Mengetahui
            // Jadwal Jaga Operator yang sudah tersimpan (opsi-opsinya sudah
            // diisi lebih dulu di openModal() lewat _populateJjoManajerDropdown()).
            this._populateJjoManajerDropdown(id, p.jjoManajerId || '');

            // Tab Keluarga
            const keluarga = p.keluarga || [];
            const pasangan = keluarga.find(k => k.tipe === 'pasangan');
            const ayah     = keluarga.find(k => k.tipe === 'ayah');
            const ibu      = keluarga.find(k => k.tipe === 'ibu');
            const anakList = keluarga.filter(k => k.tipe === 'anak');

            document.getElementById('p-namaPasangan').value = pasangan?.nama || '';
            this.renderPasanganDocBlocks(pasangan || {});

            // Link KTP (Karyawan) - preview otomatis begitu link ke-load,
            // sama seperti field KTP di Edit Profil punya user (js/profile.js).
            document.getElementById('p-fileKTP').value = p.fileKTP || '';
            this.updateKtpPreview();
            document.getElementById('p-namaAyah').value     = ayah?.nama || '';
            document.getElementById('p-namaIbu').value      = ibu?.nama || '';

            document.getElementById('anak-list').innerHTML = '';
            this.anakCount = 0;
            anakList.forEach(a => this.addAnakField(a));

            // Tab Akun
            document.getElementById('p-username').value = p.username || '';
            this._renderStatusBlokir(id, p);

        } catch (e) {
            console.error('Error load detail:', e);
        } finally {
            // Buka lagi kunci tombol Simpan (lihat catatan FIX di openModal()
            // di atas) - dijalankan baik data berhasil maupun gagal dimuat,
            // supaya admin tidak pernah terjebak tombol Simpan yang mati
            // permanen kalau requestnya gagal.
            if (saveBtn) { saveBtn.disabled = false; if (saveBtn.dataset.origText) saveBtn.innerHTML = saveBtn.dataset.origText; }
        }
    },

    // [TAMBAHAN 2026-11-24] Status blokir login (5x salah password) di tab Akun + tombol Buka Blokir.
    // Kotak ini dibuat lewat JS (tidak mengubah index.html) dan disembunyikan kalau akun normal.
    LOGIN_MAX_GAGAL: 3, // batas salah password sebelum akun terblokir - samakan dengan LOGIN_MAX_GAGAL di Auth.gs
    _renderStatusBlokir(id, p) {
        let box = document.getElementById('k-akun-blokir');
        if (!box) {
            const anchor = document.getElementById('p-password');
            const grup = anchor && anchor.closest('.form-group');
            if (!grup) return;
            box = document.createElement('div');
            box.id = 'k-akun-blokir';
            grup.parentNode.insertBefore(box, grup.nextSibling);
        }
        const terblokir = String(p && p.loginTerkunci) === '1';
        const gagal = parseInt(p && p.loginGagal, 10) || 0;
        if (!id || (!terblokir && gagal <= 0)) { box.style.display = 'none'; box.innerHTML = ''; return; }

        box.style.display = 'block';
        if (terblokir) {
            let sejak = '';
            const d = new Date(p.loginTerkunciAt);
            if (p.loginTerkunciAt && !isNaN(d.getTime())) sejak = ' sejak ' + d.toLocaleString('id-ID', { timeZone: 'Asia/Makassar', dateStyle: 'medium', timeStyle: 'short' });
            box.style.cssText = 'display:block;margin-top:4px;padding:12px;border:1px solid var(--color-danger);border-radius:8px;';
            box.innerHTML = `
                <div style="font-size:0.85rem;font-weight:600;color:var(--color-danger);"><i class="fas fa-lock"></i> Akun terblokir${sejak}</div>
                <div style="font-size:0.8rem;color:var(--text-muted);margin:4px 0 10px;">Karyawan ini salah memasukkan password ${this.LOGIN_MAX_GAGAL} kali sehingga tidak bisa login.</div>
                <button type="button" class="btn btn-primary" id="k-btn-buka-blokir" onclick="karyawanManager.bukaBlokirAkun(${Number(id)})"><i class="fas fa-unlock"></i> Buka Blokir</button>`;
        } else {
            box.style.cssText = 'display:block;margin-top:4px;font-size:0.8rem;color:var(--text-muted);';
            box.innerHTML = `<i class="fas fa-exclamation-triangle" style="color:var(--color-warning);"></i> Salah password ${gagal} dari ${this.LOGIN_MAX_GAGAL} kali (akun belum terblokir).`;
        }
    },

    async bukaBlokirAkun(id) {
        const btn = document.getElementById('k-btn-buka-blokir');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Membuka...'; }
        try {
            const admin = auth.getCurrentUser();
            const res = await api.request('unlockAkunKaryawan', { id, adminId: admin?.id, sessionToken: admin?.sessionToken });
            if (res && res.success) {
                toast.success('Blokir akun dibuka. Karyawan bisa login lagi.');
                this._renderStatusBlokir(id, {});
            } else {
                toast.error((res && (res.userMessage || res.error)) || 'Gagal membuka blokir');
                if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-unlock"></i> Buka Blokir'; }
            }
        } catch (e) {
            console.error('Gagal membuka blokir akun:', e);
            toast.error('Terjadi kesalahan, coba lagi.');
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-unlock"></i> Buka Blokir'; }
        }
    },

    resetForm() {
        const lockBox = document.getElementById('k-akun-blokir');
        if (lockBox) { lockBox.style.display = 'none'; lockBox.innerHTML = ''; }
        const fields = ['karyawan-id','p-nik','p-nama','p-jenisKelamin','p-statusPernikahan',
            'p-tempatLahir','p-tanggalLahir','p-golonganDarah','p-noTelp','p-npwp','p-ktp',
            'p-bpjsKesehatan','p-bpjsKetenagakerjaan','p-dapenma',
            'p-email','p-agama','p-alamatRumah','p-statusPekerjaan','p-statusKaryawan','p-pendidikan','p-jabatan',
            'p-unitWilayah','p-unitJaga','p-bagian','p-subBidang','p-pangkat','p-golongan',
            'p-terhitungMulai','p-masaKerja','p-tahunPensiun','p-shift','p-fileKTP',
            'p-namaPasangan','p-namaAyah','p-namaIbu','p-username','p-password'];

        fields.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        if (window.SubBidang) SubBidang.fillList(document.getElementById('p-subBidang-list'), '');
        document.querySelectorAll('#p-simKendaraan .sim-cb').forEach(cb => { cb.checked = false; }); // [TAMBAHAN 2026-11-26]

        // Select tidak punya opsi kosong, jadi default-kan manual ke 'staff'
        const roleEl = document.getElementById('p-role');
        if (roleEl) roleEl.value = 'staff';

        const approverResetEl = document.getElementById('p-locationExemptApproverId');
        if (approverResetEl) approverResetEl.value = '';
        const asmenResetEl = document.getElementById('p-asmenPenyetujuId');
        if (asmenResetEl) asmenResetEl.innerHTML = '<option value="">-- Pilih Bagian dahulu --</option>';
        const opScheduleResetEl = document.getElementById('p-operatorScheduleUnit');
        if (opScheduleResetEl) opScheduleResetEl.querySelectorAll('.op-schedule-unit-checkbox').forEach(cb => cb.checked = false);
        const jjoManajerResetEl = document.getElementById('p-jjoManajerId');
        if (jjoManajerResetEl) jjoManajerResetEl.value = '';
        const pengadaanResetEl = document.getElementById('p-pejabatPengadaan');
        if (pengadaanResetEl) pengadaanResetEl.checked = false;
        const sharedMenusResetEl = document.getElementById('p-sharedAdminMenus');
        if (sharedMenusResetEl) sharedMenusResetEl.querySelectorAll('.shared-admin-menu-checkbox').forEach(cb => cb.checked = false);

        document.getElementById('foto-preview').src = '';
        document.getElementById('foto-preview').style.display = 'none';
        document.getElementById('foto-placeholder').style.display = 'block';
        document.getElementById('anak-list').innerHTML = '';
        this.renderPasanganDocBlocks();
        this.updateKtpPreview();
        document.getElementById('karyawan-foto-file').value = '';
    },

    // Preview "Link KTP (Karyawan)" - persis pola updateKtpUserPreview di
    // js/profile.js, auto-update tiap kali link diketik/tempel.
    updateKtpPreview() {
        const input = document.getElementById('p-fileKTP');
        const previewEl = document.getElementById('p-fileKTP-preview');
        if (!input || !previewEl) return;
        const rawUrl = input.value;
        previewEl.style.display = rawUrl ? 'block' : 'none';
        const previewUrl = this.normalizeDriveLink(rawUrl);
        previewEl.innerHTML = previewUrl
            ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
            : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark"></i><span style="font-size:0.75rem;">${rawUrl ? 'Link tidak valid' : 'Belum ada link'}</span></div>`;
    },

    // Blok 1 field dokumen (link + preview) untuk 1 anak - dipakai 4x
    // (KTP, KTA, Akta Kelahiran, KK) supaya tidak menulis ulang HTML yang
    // sama 4 kali di addAnakField().
    _anakDocBlock(n, key, label, url) {
        const previewUrl = url ? this.normalizeDriveLink(url) : '';
        return `
            <div>
                <label style="font-size:0.8rem;color:var(--text-muted);display:block;margin-bottom:4px;">${label}</label>
                <input type="url" class="anak-${key}Url" value="${this._esc(url || '')}"
                    placeholder="Link Google Drive ${label}"
                    oninput="karyawanManager.updateAnakDocPreview(${n}, '${key}')"
                    style="width:100%;padding:6px 10px;border:1px solid var(--border-color);border-radius:6px;font-size:0.85rem;margin-bottom:6px;font-family:inherit;">
                <div id="anak-${n}-${key}-preview" style="position:relative;height:180px;border:1px solid var(--border-color);border-radius:8px;overflow:hidden;background:var(--bg-secondary,#f8f9fa);display:${url ? 'block' : 'none'};">
                    ${previewUrl
                        ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
                        : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark"></i><span style="font-size:0.75rem;">${url ? 'Link tidak valid' : 'Belum ada link'}</span></div>`}
                </div>
            </div>
        `;
    },

    // data bisa berupa string (nama saja, kompatibel data lama) atau object
    // { nama, ktpUrl, ktaUrl, aktaUrl, kkUrl } untuk data yang sudah lengkap
    // dengan dokumen per anak.
    addAnakField(data = {}) {
        const a = (typeof data === 'string') ? { nama: data } : (data || {});
        this.anakCount++;
        const n = this.anakCount;
        const div = document.createElement('div');
        div.style.cssText = 'border:1px solid var(--border-color);border-radius:8px;padding:1rem;margin-bottom:1rem;';
        div.id = `anak-row-${n}`;
        div.innerHTML = `
            <div style="display:flex;gap:8px;margin-bottom:12px;align-items:center;">
                <input type="text" class="anak-nama" value="${this._esc(a.nama || '')}" placeholder="Nama anak ke-${n}"
                    style="flex:1;padding:8px 12px;border:1px solid var(--border-color);border-radius:8px;font-family:inherit;">
                <button type="button" onclick="document.getElementById('anak-row-${n}').remove()"
                    style="background:#EF4444;color:#fff;border:none;padding:8px 10px;border-radius:6px;cursor:pointer;flex-shrink:0;">
                    <i class="fas fa-trash"></i>
                </button>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                ${this._anakDocBlock(n, 'ktp', 'Link KTP', a.ktpUrl)}
                ${this._anakDocBlock(n, 'akta', 'Link Akta Kelahiran', a.aktaUrl)}
            </div>
        `;
        document.getElementById('anak-list').appendChild(div);
    },

    // Blok dokumen (link + preview) untuk Pasangan - sama persis stylenya
    // dengan _anakDocBlock() tapi ID-nya tetap (bukan per-index) karena
    // pasangan cuma 1, bukan daftar.
    _pasanganDocBlock(key, label, url) {
        const previewUrl = url ? this.normalizeDriveLink(url) : '';
        return `
            <div>
                <label style="font-size:0.8rem;color:var(--text-muted);display:block;margin-bottom:4px;">${label}</label>
                <input type="url" id="p-pasangan-${key}Url" value="${this._esc(url || '')}"
                    placeholder="Link Google Drive ${label}"
                    oninput="karyawanManager.updatePasanganDocPreview('${key}')"
                    style="width:100%;padding:6px 10px;border:1px solid var(--border-color);border-radius:6px;font-size:0.85rem;margin-bottom:6px;font-family:inherit;">
                <div id="p-pasangan-${key}-preview" style="position:relative;height:180px;border:1px solid var(--border-color);border-radius:8px;overflow:hidden;background:var(--bg-secondary,#f8f9fa);display:${url ? 'block' : 'none'};">
                    ${previewUrl
                        ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
                        : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark"></i><span style="font-size:0.75rem;">${url ? 'Link tidak valid' : 'Belum ada link'}</span></div>`}
                </div>
            </div>
        `;
    },

    // Render 3 blok dokumen Pasangan (KTP, KTA, KK) ke #p-pasangan-doc-list
    renderPasanganDocBlocks(pasangan = {}) {
        const container = document.getElementById('p-pasangan-doc-list');
        if (!container) return;
        container.innerHTML = `
            ${this._pasanganDocBlock('ktp', 'Link KTP (Pasangan)', pasangan.ktpUrl)}
            ${this._pasanganDocBlock('kta', 'Link KTA (Pasangan)', pasangan.ktaUrl)}
            ${this._pasanganDocBlock('kk', 'Link Kartu Keluarga (KK) Pasangan', pasangan.kkUrl)}
        `;
    },

    // Update preview 1 dokumen Pasangan tertentu saat link-nya diketik/tempel
    updatePasanganDocPreview(key) {
        const input = document.getElementById(`p-pasangan-${key}Url`);
        const previewEl = document.getElementById(`p-pasangan-${key}-preview`);
        if (!input || !previewEl) return;
        const rawUrl = input.value;
        previewEl.style.display = rawUrl ? 'block' : 'none';
        const previewUrl = this.normalizeDriveLink(rawUrl);
        previewEl.innerHTML = previewUrl
            ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
            : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark"></i><span style="font-size:0.75rem;">${rawUrl ? 'Link tidak valid' : 'Belum ada link'}</span></div>`;
    },

    // Update preview 1 dokumen anak tertentu saat link-nya diketik/tempel
    updateAnakDocPreview(n, key) {
        const input = document.querySelector(`#anak-row-${n} .anak-${key}Url`);
        const previewEl = document.getElementById(`anak-${n}-${key}-preview`);
        if (!input || !previewEl) return;
        const rawUrl = input.value;
        previewEl.style.display = rawUrl ? 'block' : 'none';
        const previewUrl = this.normalizeDriveLink(rawUrl);
        previewEl.innerHTML = previewUrl
            ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
            : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark"></i><span style="font-size:0.75rem;">${rawUrl ? 'Link tidak valid' : 'Belum ada link'}</span></div>`;
    },

    /**
     * Hitung otomatis Tahun Pensiun = Tahun Lahir + 56 (rumus sama seperti
     * di Excel), dipanggil setiap field Tanggal Lahir berubah. Hasilnya
     * tetap bisa diubah manual sesudahnya kalau memang perlu (misal ada
     * aturan usia pensiun khusus untuk jabatan tertentu).
     */
    autoHitungTahunPensiun() {
        const tgl = document.getElementById('p-tanggalLahir').value;
        if (!tgl) return;
        const tahunLahir = parseInt(tgl.split('-')[0], 10);
        if (isNaN(tahunLahir)) return;
        document.getElementById('p-tahunPensiun').value = tahunLahir + 56;
    },

    /**
     * Hitung otomatis Masa Kerja = Terhitung Mulai s/d hari ini, dalam
     * format "Tahun/Bulan" (contoh: 21/3 = 21 tahun 3 bulan). Dipanggil
     * setiap field Terhitung Mulai berubah, dan setiap kali data karyawan
     * dimuat supaya nilainya selalu segar sesuai tanggal hari ini.
     */
    autoHitungMasaKerja() {
        const tgl = document.getElementById('p-terhitungMulai').value;
        const target = document.getElementById('p-masaKerja');
        if (!tgl) { target.value = ''; return; }

        const mulai = new Date(tgl);
        const hariIni = new Date();
        if (isNaN(mulai.getTime())) { target.value = ''; return; }

        let tahun = hariIni.getFullYear() - mulai.getFullYear();
        let bulan = hariIni.getMonth() - mulai.getMonth();
        if (hariIni.getDate() < mulai.getDate()) bulan--;
        if (bulan < 0) { tahun--; bulan += 12; }
        if (tahun < 0) { tahun = 0; bulan = 0; }

        target.value = `${tahun}/${bulan}`;
    },

    previewFoto(input) {
        if (input.files && input.files[0]) {
            const reader = new FileReader();
            reader.onload = e => {
                document.getElementById('foto-preview').src = e.target.result;
                document.getElementById('foto-preview').style.display = 'block';
                document.getElementById('foto-placeholder').style.display = 'none';
            };
            reader.readAsDataURL(input.files[0]);
        }
    },

    async saveKaryawan() {
        const nama = document.getElementById('p-nama').value.trim();
        if (!nama) {
            toast.error('Nama karyawan harus diisi!');
            this.switchTab('profil');
            return;
        }

        // Kumpulkan data keluarga
        const keluarga = [];
        const namaPasangan = document.getElementById('p-namaPasangan').value.trim();
        const pasanganKtpUrl = document.getElementById('p-pasangan-ktpUrl')?.value.trim() || '';
        const pasanganKtaUrl = document.getElementById('p-pasangan-ktaUrl')?.value.trim() || '';
        const pasanganKkUrl  = document.getElementById('p-pasangan-kkUrl')?.value.trim()  || '';

        // Link dokumen Pasangan cuma bisa tersimpan kalau Nama Pasangan juga
        // diisi (dokumen menempel ke data Pasangan, bukan berdiri sendiri) -
        // kasih tahu admin duluan daripada link-nya diam-diam tidak tersimpan.
        if (!namaPasangan && (pasanganKtpUrl || pasanganKtaUrl || pasanganKkUrl)) {
            toast.error('Isi dulu Nama Pasangan sebelum link dokumennya bisa disimpan!');
            this.switchTab('keluarga');
            return;
        }

        if (namaPasangan) {
            keluarga.push({
                tipe: 'pasangan',
                nama: namaPasangan,
                ktpUrl: pasanganKtpUrl,
                ktaUrl: pasanganKtaUrl,
                kkUrl:  pasanganKkUrl
            });
        }

        const anakRows = document.querySelectorAll('#anak-list > div');
        anakRows.forEach(row => {
            const namaEl = row.querySelector('.anak-nama');
            const nama = namaEl ? namaEl.value.trim() : '';
            if (!nama) return;
            keluarga.push({
                tipe: 'anak',
                nama,
                ktpUrl:  row.querySelector('.anak-ktpUrl')?.value.trim()  || '',
                aktaUrl: row.querySelector('.anak-aktaUrl')?.value.trim() || ''
            });
        });

        const namaAyah = document.getElementById('p-namaAyah').value.trim();
        if (namaAyah) keluarga.push({ tipe: 'ayah', nama: namaAyah });

        const namaIbu = document.getElementById('p-namaIbu').value.trim();
        if (namaIbu) keluarga.push({ tipe: 'ibu', nama: namaIbu });

        const data = {
            nik:              document.getElementById('p-nik').value.trim(),
            nama,
            jenisKelamin:     document.getElementById('p-jenisKelamin').value,
            statusPernikahan: document.getElementById('p-statusPernikahan').value,
            tempatLahir:      document.getElementById('p-tempatLahir').value.trim(),
            tanggalLahir:     document.getElementById('p-tanggalLahir').value,
            golonganDarah:    document.getElementById('p-golonganDarah').value,
            noTelp:           document.getElementById('p-noTelp').value.trim(),
            npwp:             document.getElementById('p-npwp').value.trim(),
            ktp:              document.getElementById('p-ktp').value.trim(),
            bpjsKesehatan:       document.getElementById('p-bpjsKesehatan').value.trim(),
            bpjsKetenagakerjaan: document.getElementById('p-bpjsKetenagakerjaan').value.trim(),
            dapenma:             document.getElementById('p-dapenma').value.trim(),
            simKendaraan:        Array.from(document.querySelectorAll('#p-simKendaraan .sim-cb:checked')).map(cb => cb.value).join(', '),
            fileKTP:          document.getElementById('p-fileKTP')?.value.trim() || '',
            email:            document.getElementById('p-email').value.trim(),
            agama:            document.getElementById('p-agama').value,
            alamatRumah:      document.getElementById('p-alamatRumah').value.trim(),
            statusPekerjaan:  document.getElementById('p-statusPekerjaan').value,
            statusKaryawan:   document.getElementById('p-statusKaryawan').value,
            pendidikan:       document.getElementById('p-pendidikan').value,
            jabatan:          document.getElementById('p-jabatan').value.trim(),
            // Unit Wilayah & Unit Jaga di form ini dipisah jadi 2 dropdown,
            // tapi TETAP disimpan sebagai SATU field ("unitWilayah") persis
            // seperti sebelumnya - supaya surat Izin/Cuti, tabel Data
            // Karyawan, dan Jadwal Jaga Operator tidak perlu tahu apa-apa
            // soal pemisahan ini (lihat onUnitWilayahChange()/
            // onUnitJagaChange() di atas yang menjamin cuma salah satu
            // dropdown ini yang terisi).
            unitWilayah:      document.getElementById('p-unitJaga').value.trim() || document.getElementById('p-unitWilayah').value.trim(),
            bagian:           document.getElementById('p-bagian').value.trim(),
            subBidang:        (document.getElementById('p-subBidang')?.value || '').trim(),
            role:             document.getElementById('p-role').value,
            pangkat:          document.getElementById('p-pangkat').value.trim(),
            golongan:         document.getElementById('p-golongan').value.trim(),
            terhitungMulai:   document.getElementById('p-terhitungMulai').value,
            masaKerja:        document.getElementById('p-masaKerja').value.trim(),
            tahunPensiun:     document.getElementById('p-tahunPensiun').value.trim(),
            shift:            document.getElementById('p-shift').value,
            locationExemptApproverId: document.getElementById('p-locationExemptApproverId')?.value || '',
            asmenPenyetujuId: document.getElementById('p-asmenPenyetujuId')?.value || '',
            operatorScheduleUnit: Array.from(document.querySelectorAll('#p-operatorScheduleUnit .op-schedule-unit-checkbox:checked')).map(cb => cb.value).join(','),
            // PENAMBAHAN (2026-09-08): Manajer yang otomatis muncul sebagai
            // "Diketahui Oleh" saat Cetak Jadwal Jaga Operator - lihat
            // _populateJjoManajerDropdown() di atas.
            jjoManajerId:     document.getElementById('p-jjoManajerId')?.value || '',
            // Menu Admin yang dibagikan ke karyawan ini (teks dipisah koma)
            sharedAdminMenus: Array.from(document.querySelectorAll('#p-sharedAdminMenus .shared-admin-menu-checkbox:checked')).map(cb => cb.value).join(','),
            // Pejabat Pengadaan (menu Permintaan Barang) - '1' = ya, '' = bukan
            pejabatPengadaan: document.getElementById('p-pejabatPengadaan')?.checked ? '1' : '',
            username:         document.getElementById('p-username').value.trim(),
            keluarga
        };

        const pwd = document.getElementById('p-password').value;
        if (pwd) data.password = pwd;

        // UX: nonaktifkan tombol + tampilkan status "Menyimpan..." selama
        // proses berjalan - supaya karyawan/admin yang klik Simpan langsung
        // dapat feedback instan (bukan cuma diam sampai notif toast muncul),
        // dan supaya tidak sampai ke-klik dobel (kirim request 2x) yang
        // justru bikin prosesnya terasa lebih lambat lagi.
        const saveBtn = document.getElementById('btn-save-karyawan');
        const saveBtnOriginalHtml = saveBtn ? saveBtn.innerHTML : '';
        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...';
        }

        try {
            let result;
            let savedId = this.editingId;

            if (this.editingId) {
                result = await api.updateKaryawan(this.editingId, data);
            } else {
                if (!data.password) data.password = '1234';
                result = await api.addKaryawan(data);
                if (result.success) savedId = result.data.id;
            }

            if (!result.success) {
                toast.error(result.error || 'Gagal menyimpan data');
                return;
            }

            // Data utama sudah tersimpan di titik ini - tampilkan notifikasi
            // berhasil SEKARANG (bukan menunggu upload foto di bawah, yang
            // bisa memakan waktu ekstra beberapa detik sendiri) supaya
            // notifikasi terasa muncul cepat begitu data benar-benar sudah
            // aman tersimpan. Upload foto (kalau ada) tetap lanjut di
            // belakang layar sebelum modal ditutup.
            toast.success(this.editingId ? 'Data karyawan berhasil diperbarui!' : 'Karyawan berhasil ditambahkan!');

            // Upload foto jika ada
            const fotoFile = document.getElementById('karyawan-foto-file')?.files[0];
            if (fotoFile && savedId) {
                const newFotoUrl = await this.uploadFoto(savedId, fotoFile);

                // Kalau admin kebetulan mengedit data DIRINYA SENDIRI lewat
                // panel Kelola Karyawan ini (bukan lewat "Edit Profil" di
                // profile.js), sesi login (auth.currentUser.avatar) juga
                // harus disinkronkan - kalau tidak, foto acuan yang dipakai
                // face-recognition.js saat admin itu sendiri absen akan
                // tetap memakai foto LAMA sampai admin logout/login ulang.
                // Lihat catatan yang sama di profile.js saveMyProfile().
                if (newFotoUrl) {
                    const currentUser = auth.getCurrentUser ? auth.getCurrentUser() : null;
                    // Untuk akun Admin, ID di sesi login (currentUser.id)
                    // adalah ID di sheet "Users", BUKAN ID di sheet
                    // "Employees" - ID Employees-nya ada di
                    // currentUser.employeeId (sama seperti pola myId di
                    // profile.js/auth.js). Karyawan biasa (bukan admin)
                    // memang id sesi = id Employees.
                    const myEmployeeId = (currentUser && currentUser.role === 'admin')
                        ? currentUser.employeeId
                        : (currentUser ? currentUser.id : null);
                    if (currentUser && myEmployeeId && String(myEmployeeId) === String(savedId)) {
                        currentUser.avatar = newFotoUrl;
                        if (typeof storage !== 'undefined') storage.set('session', currentUser);
                        if (auth.updateUserUI) auth.updateUserUI();
                        if (typeof faceRecognition !== 'undefined') {
                            faceRecognition._referenceDescriptor = null;
                            faceRecognition._referenceDescriptorAvatarUrl = null;
                        }
                    }
                }
            }

            this.closeModal();
            await this.loadKaryawan();

        } catch (e) {
            console.error('Error save:', e);
            toast.error('Terjadi kesalahan saat menyimpan');
        } finally {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = saveBtnOriginalHtml;
            }
        }
    },

    async uploadFoto(id, file) {
        // Balikin URL foto baru dari backend (dibutuhkan pemanggil untuk
        // menyinkronkan sesi login kalau yang diedit adalah admin itu
        // sendiri - lihat saveKaryawan()). null kalau upload gagal.
        // Foto dibatasi maksimal 500 KB (gambar lebih besar dikecilkan otomatis).
        file = await berkasUpload.fit(file, 500 * 1024);
        if (!file) return null;
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = async (e) => {
                const base64 = e.target.result.split(',')[1];
                const mimeType = file.type;
                let fotoUrl = null;
                try {
                    const result = await api.uploadFotoKaryawan(id, base64, mimeType);
                    if (result && result.success && result.data && result.data.fotoUrl) {
                        fotoUrl = result.data.fotoUrl;
                    }
                } catch (err) {
                    console.error('Upload foto gagal:', err);
                }
                resolve(fotoUrl);
            };
            reader.readAsDataURL(file);
        });
    },

    async uploadFileSK(id, file) {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = async (e) => {
                const base64 = e.target.result.split(',')[1];
                const mimeType = file.type;
                try {
                    await api.uploadFileSK(id, base64, mimeType, file.name);
                } catch (err) {
                    console.error('Upload berkas SK gagal:', err);
                }
                resolve();
            };
            reader.readAsDataURL(file);
        });
    },

    async uploadFileGeneric(id, file, apiMethod, label) {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = async (e) => {
                const base64   = e.target.result.split(',')[1];
                const mimeType = file.type;
                try {
                    if (typeof api[apiMethod] === 'function') {
                        await api[apiMethod](id, base64, mimeType, file.name);
                    } else {
                        // Fallback: gunakan uploadFileSK dengan field berbeda jika API belum ada
                        console.warn(`api.${apiMethod} belum tersedia, upload ${label} dilewati`);
                    }
                } catch (err) {
                    console.error(`Upload berkas ${label} gagal:`, err);
                }
                resolve();
            };
            reader.readAsDataURL(file);
        });
    },

    /**
     * [PERBAIKAN PERFORMA] Kerangka (skeleton) modal Detail Karyawan yang
     * ditampilkan SEKETIKA saat tombol mata diklik, SEBELUM data dari server
     * selesai dimuat. Bagian kepala (foto, nama, jabatan, unit wilayah,
     * badge status) diisi dari baris tabel yang SUDAH ada di memori
     * (this.karyawanList - hasil getKaryawanList() saat halaman dibuka),
     * jadi tidak perlu menunggu jaringan sama sekali. Sisanya berupa
     * placeholder abu-abu berdenyut + tulisan "Memuat detail karyawan..."
     * yang otomatis tergantikan isi sebenarnya begitu data tiba.
     */
    _renderDetailSkeleton(preview) {
        const colors = ['#F59E0B','#3B82F6','#10B981','#EF4444','#8B5CF6'];
        const nama = preview?.nama || '';
        const color = colors[(nama || '').charCodeAt(0) % colors.length] || colors[0];
        const initials = (nama || 'P').split(' ').map(w => w[0]).join('').substring(0,2).toUpperCase();

        const fotoHtml = preview?.foto
            ? `<img src="${preview.foto}" style="width:90px;height:90px;border-radius:50%;object-fit:cover;border:3px solid var(--color-primary);">`
            : `<div style="width:90px;height:90px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-size:1.8rem;font-weight:700;">${initials}</div>`;

        const statusColor = preview?.statusKaryawan === 'AKTIF' ? '#10B981' : '#F59E0B';
        const bar = (w) => `<div style="height:12px;width:${w};border-radius:6px;background:var(--border-color);opacity:0.55;margin:14px 0;"></div>`;

        return `
            <div style="text-align:center;margin-bottom:1.5rem;">
                ${fotoHtml}
                <h3 style="margin-top:0.75rem;font-size:1.1rem;">${nama || 'Memuat...'}</h3>
                <p style="color:var(--text-muted);font-size:0.85rem;">${preview?.jabatan || ''} ${preview?.unitWilayah ? '— ' + preview.unitWilayah : ''}</p>
                ${preview?.statusKaryawan ? `<span style="background:${statusColor}20;color:${statusColor};padding:3px 12px;border-radius:20px;font-size:0.8rem;font-weight:600;">${preview.statusKaryawan}</span>` : ''}
            </div>
            <div style="text-align:center;color:var(--text-muted);font-size:0.85rem;margin-bottom:1rem;">
                <i class="fas fa-spinner fa-spin"></i> Memuat detail karyawan...
            </div>
            ${bar('100%')}${bar('85%')}${bar('92%')}${bar('70%')}${bar('88%')}${bar('60%')}
        `;
    },

    async viewDetail(id) {
        const modal = document.getElementById('modal-detail-karyawan');
        const contentEl = document.getElementById('detail-karyawan-content');

        // [PERBAIKAN PERFORMA] Modal dibuka DULUAN (dengan skeleton di atas),
        // baru datanya diambil. SEBELUMNYA seluruh isi fungsi ini menunggu
        // request selesai dulu sebelum menyentuh DOM sama sekali, sehingga
        // setelah tombol mata diklik TIDAK ADA reaksi apa pun selama beberapa
        // detik - terasa seperti aplikasi macet/tombolnya tidak berfungsi,
        // sampai admin sering mengklik berulang kali.
        if (contentEl) {
            const preview = (this.karyawanList || []).find(k => String(k.id) === String(id));
            contentEl.innerHTML = this._renderDetailSkeleton(preview);
        }
        if (modal) modal.style.display = 'flex';

        // Penanda request TERAKHIR - kalau admin buru-buru mengklik ikon mata
        // beberapa karyawan berurutan, hanya respons dari klik PALING AKHIR
        // yang boleh menimpa isi modal (tanpa ini, respons lama yang datang
        // belakangan bisa menampilkan karyawan yang salah).
        this._detailReqToken = (this._detailReqToken || 0) + 1;
        const reqToken = this._detailReqToken;

        try {
            // [PERBAIKAN PERFORMA] Tiga request ini SEBELUMNYA dijalankan
            // BERURUTAN: getKaryawanDetail() ditunggu sampai selesai dulu,
            // BARU getLeaveBalance() & getIzinHarianBalance() dijalankan -
            // jadi total 2 kali bolak-balik ke server Apps Script (yang
            // memang lambat, ~1-3 detik sekali jalan). Padahal ketiganya
            // sama sekali tidak saling bergantung (semuanya hanya butuh
            // `id`), jadi sekarang dijalankan BERBARENGAN dalam satu
            // Promise.all - waktu tunggunya jadi selama request TERLAMA
            // saja, bukan jumlah ketiganya (kira-kira setengahnya).
            const [result, leaveBalanceRes, izinHarianBalanceRes] = await Promise.all([
                api.getKaryawanDetail(id),
                api.getLeaveBalance(id).catch(() => null),
                api.getIzinHarianBalance(id).catch(() => null)
            ]);

            if (reqToken !== this._detailReqToken) return; // sudah disalip klik yang lebih baru

            if (!result.success) {
                toast.error('Data tidak ditemukan');
                if (modal) modal.style.display = 'none';
                return;
            }
            const p = result.data;
            const keluarga = p.keluarga || [];

            // [TAMBAHAN] Kuota Cuti & Izin Harian karyawan ini - 2 kartu kecil
            // di bagian atas detail (lihat markup di bawah, tepat setelah
            // badge status) - permintaan admin supaya bisa lihat sisa kuota
            // tanpa buka halaman Rekap Cuti & Izin terpisah. Sisa Cuti dihitung
            // backend (sama persis getLeaveBalance() yang dipakai halaman
            // "Request Cuti" karyawan sendiri - lihat cuti.js/Leave.gs).
            //
            // [DIUBAH] Sisa Izin Harian dulu dihitung ulang di sini
            // client-side dengan kuota hardcode 2 (belum ada endpoint
            // backend-nya). Sekarang dihitung backend juga lewat
            // getIzinHarianBalance() (Izin.gs) - PERSIS pola yang sama
            // dengan getLeaveBalance() di atas - supaya konsisten & supaya
            // kuotanya bisa di-override per-karyawan (lihat adjustKuota()
            // di bawah). Kedua kartu ini sekarang BISA DIUBAH kuotanya
            // (tombol +/-, khusus di halaman Admin ini) - gagal muat
            // salah satu/keduanya TIDAK boleh menggagalkan detail karyawan
            // yang lain, cukup tampil '-'.
            // [DIUBAH - PERBAIKAN PERFORMA] Kedua respons kuota di bawah
            // SEKARANG sudah ikut diambil berbarengan di Promise.all paling
            // atas (leaveBalanceRes & izinHarianBalanceRes), jadi di sini
            // tinggal dibaca hasilnya - tidak ada lagi request tambahan yang
            // baru mulai jalan setelah detail karyawan selesai dimuat.
            // Gagal muat salah satu/keduanya TETAP tidak boleh menggagalkan
            // detail karyawan yang lain (sudah ditangani .catch(() => null)
            // di masing-masing request), cukup tampil '-'.
            let sisaCuti = '-';
            let sisaIzinHarian = '-';
            let kuotaCuti = 12;
            let kuotaIzinHarian = 2;
            let terpakaiCuti = 0;
            let terpakaiIzinHarian = 0;
            try {
                if (leaveBalanceRes && leaveBalanceRes.success && leaveBalanceRes.data) {
                    sisaCuti = leaveBalanceRes.data.sisa;
                    kuotaCuti = leaveBalanceRes.data.kuota;
                    terpakaiCuti = leaveBalanceRes.data.terpakai;
                }
                if (izinHarianBalanceRes && izinHarianBalanceRes.success && izinHarianBalanceRes.data) {
                    sisaIzinHarian = izinHarianBalanceRes.data.sisa;
                    kuotaIzinHarian = izinHarianBalanceRes.data.kuota;
                    terpakaiIzinHarian = izinHarianBalanceRes.data.terpakai;
                }
            } catch (e) {
                console.error('Gagal memuat kuota Cuti/Izin Harian karyawan:', e);
            }

            // [TAMBAHAN] Simpan kuota & terpakai di cache per-id supaya
            // tombol +/- (lihat adjustKuota()) bisa langsung update angka
            // Kuota/Sisa di kartu tanpa perlu buka ulang modal ini.
            this._kuotaCache = this._kuotaCache || {};
            this._kuotaCache[id] = { kuotaCutiTahunan: kuotaCuti, terpakaiCuti, kuotaIzinHarianTahunan: kuotaIzinHarian, terpakaiIzinHarian };

            const pasangan = keluarga.find(k => k.tipe === 'pasangan');
            const ayah     = keluarga.find(k => k.tipe === 'ayah');
            const ibu      = keluarga.find(k => k.tipe === 'ibu');
            const anak     = keluarga.filter(k => k.tipe === 'anak');

            const colors = ['#F59E0B','#3B82F6','#10B981','#EF4444','#8B5CF6'];
            const color  = colors[(p.nama || '').charCodeAt(0) % colors.length];
            const initials = (p.nama || 'P').split(' ').map(w => w[0]).join('').substring(0,2).toUpperCase();

            const fotoHtml = p.foto
                ? `<img src="${p.foto}" style="width:90px;height:90px;border-radius:50%;object-fit:cover;border:3px solid var(--color-primary);">`
                : `<div style="width:90px;height:90px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-size:1.8rem;font-weight:700;">${initials}</div>`;

            const field = (label, value) => value
                ? `<div style="display:flex;padding:8px 0;border-bottom:1px solid var(--border-color);">
                        <span style="min-width:160px;color:var(--text-muted);font-size:0.85rem;">${label}</span>
                        <span style="font-weight:500;font-size:0.85rem;">${value}</span>
                   </div>`
                : '';

            const statusColor = p.statusKaryawan === 'AKTIF' ? '#10B981' : '#F59E0B';

            document.getElementById('detail-karyawan-content').innerHTML = `
                <div style="text-align:center;margin-bottom:1.5rem;">
                    ${fotoHtml}
                    <h3 style="margin-top:0.75rem;font-size:1.1rem;">${p.nama || '-'}</h3>
                    <p style="color:var(--text-muted);font-size:0.85rem;">${p.jabatan || ''} — ${p.unitWilayah || ''}</p>
                    <span style="background:${statusColor}20;color:${statusColor};padding:3px 12px;border-radius:20px;font-size:0.8rem;font-weight:600;">${p.statusKaryawan || ''}</span>
                </div>

                <div style="display:flex;gap:8px;margin-bottom:1.5rem;">
                    <div style="flex:1;background:rgba(245,158,11,0.08);border-radius:8px;padding:8px 6px;text-align:center;">
                        <div style="display:flex;align-items:center;justify-content:center;gap:8px;">
                            <button type="button" title="Kurangi Kuota Cuti" onclick="karyawanManager.adjustKuota('${id}','cuti',-1)" style="width:22px;height:22px;flex-shrink:0;border:none;border-radius:50%;background:var(--color-danger);color:#fff;font-weight:700;font-size:0.9rem;line-height:1;cursor:pointer;">−</button>
                            <input type="number" min="0" step="1" inputmode="numeric" id="kartu-kuota-cuti-value" value="${kuotaCuti}" title="Ketik angka kuota Cuti lalu tekan Enter" onfocus="this.select()" onkeydown="if(event.key==='Enter'){this.blur();}" onchange="karyawanManager.setKuota('${id}','cuti',this.value)" style="width:56px;text-align:center;font-size:1rem;font-weight:700;color:var(--color-primary);background:#fff;border:1px solid var(--border-color,#e5e7eb);border-radius:6px;padding:2px 4px;">
                            <button type="button" title="Tambah Kuota Cuti" onclick="karyawanManager.adjustKuota('${id}','cuti',1)" style="width:22px;height:22px;flex-shrink:0;border:none;border-radius:50%;background:var(--color-success);color:#fff;font-weight:700;font-size:0.9rem;line-height:1;cursor:pointer;">+</button>
                        </div>
                        <div style="font-size:0.65rem;color:var(--text-muted);margin-top:2px;">Kuota Cuti/Thn (Sisa: <span id="kartu-sisa-cuti-value">${sisaCuti}</span>)</div>
                    </div>
                    <div style="flex:1;background:rgba(245,158,11,0.08);border-radius:8px;padding:8px 6px;text-align:center;">
                        <div style="display:flex;align-items:center;justify-content:center;gap:8px;">
                            <button type="button" title="Kurangi Kuota Izin Harian" onclick="karyawanManager.adjustKuota('${id}','izin',-1)" style="width:22px;height:22px;flex-shrink:0;border:none;border-radius:50%;background:var(--color-danger);color:#fff;font-weight:700;font-size:0.9rem;line-height:1;cursor:pointer;">−</button>
                            <input type="number" min="0" step="1" inputmode="numeric" id="kartu-kuota-izin-value" value="${kuotaIzinHarian}" title="Ketik angka kuota Izin Harian lalu tekan Enter" onfocus="this.select()" onkeydown="if(event.key==='Enter'){this.blur();}" onchange="karyawanManager.setKuota('${id}','izin',this.value)" style="width:56px;text-align:center;font-size:1rem;font-weight:700;color:var(--color-primary);background:#fff;border:1px solid var(--border-color,#e5e7eb);border-radius:6px;padding:2px 4px;">
                            <button type="button" title="Tambah Kuota Izin Harian" onclick="karyawanManager.adjustKuota('${id}','izin',1)" style="width:22px;height:22px;flex-shrink:0;border:none;border-radius:50%;background:var(--color-success);color:#fff;font-weight:700;font-size:0.9rem;line-height:1;cursor:pointer;">+</button>
                        </div>
                        <div style="font-size:0.65rem;color:var(--text-muted);margin-top:2px;">Kuota Izin Harian/Thn (Sisa: <span id="kartu-sisa-izin-value">${sisaIzinHarian}</span>)</div>
                    </div>
                </div>

                <div style="margin-bottom:1.5rem;">
                    <div style="font-weight:600;color:var(--color-primary);margin-bottom:0.5rem;font-size:0.9rem;">
                        <i class="fas fa-user"></i> DATA PRIBADI
                    </div>
                    ${field('NIK', p.nik)}
                    ${field('Jenis Kelamin', p.jenisKelamin)}
                    ${field('Status Pernikahan', p.statusPernikahan === 'K' ? 'Kawin' : p.statusPernikahan === 'TK' ? 'Belum Kawin' : p.statusPernikahan)}
                    ${field('Tempat, Tgl Lahir', p.tempatLahir && p.tanggalLahir ? `${p.tempatLahir}, ${p.tanggalLahir}` : '')}
                    ${field('Golongan Darah', p.golonganDarah)}
                    ${field('No. KTP', p.ktp)}
                    ${field('NPWP', p.npwp)}
                    ${field('No. BPJS Kesehatan', p.bpjsKesehatan)}
                    ${field('No. BPJS Ketenagakerjaan', p.bpjsKetenagakerjaan)}
                    ${field('No. Dapenma', p.dapenma)}
                    ${field('SIM Kendaraan', p.simKendaraan)}
                    ${field('No. Telp', p.noTelp)}
                    ${field('Email', p.email)}
                    ${field('Alamat Rumah', p.alamatRumah)}
                </div>

                <div style="margin-bottom:1.5rem;">
                    <div style="font-weight:600;color:var(--color-primary);margin-bottom:0.5rem;font-size:0.9rem;">
                        <i class="fas fa-briefcase"></i> DATA KEPEGAWAIAN
                    </div>
                    ${field('Status Pekerjaan', p.statusPekerjaan)}
                    ${field('Pendidikan', p.pendidikan)}
                    ${field('Jabatan', p.jabatan)}
                    ${field('Unit Wilayah', p.unitWilayah)}
                    ${field('Sub Bidang / Seksi', p.subBidang)}
                    ${field('Pangkat', p.pangkat)}
                    ${field('Golongan', p.golongan)}
                    ${field('Terhitung Mulai', p.terhitungMulai)}
                    ${field('Masa Kerja', p.masaKerja)}
                    ${field('Tahun Pensiun', p.tahunPensiun)}
                    ${field('Jadwal', p.shift)}
                </div>

                ${(p.fileSK || p.fileKTP || p.fileIjazah || p.fileSertifikat) ? `
                <div style="margin-bottom:1.5rem;">
                    <div style="font-weight:600;color:var(--color-primary);margin-bottom:0.5rem;font-size:0.9rem;">
                        <i class="fas fa-folder-open"></i> BERKAS DOKUMEN
                    </div>
                    ${p.fileSK ? field('Surat SK', `<a href="${p.fileSK}" target="_blank" style="color:var(--color-primary);"><i class="fas fa-file-pdf"></i> Lihat Berkas</a>`) : ''}
                    ${p.fileKTP ? field('KTP', `<a href="${p.fileKTP}" target="_blank" style="color:#3B82F6;"><i class="fas fa-id-card"></i> Lihat Berkas</a>`) : ''}
                    ${p.fileIjazah ? field('Ijazah', `<a href="${p.fileIjazah}" target="_blank" style="color:#10B981;"><i class="fas fa-graduation-cap"></i> Lihat Berkas</a>`) : ''}
                    ${p.fileSertifikat ? field('Sertifikat', `<a href="${p.fileSertifikat}" target="_blank" style="color:#F59E0B;"><i class="fas fa-certificate"></i> Lihat Berkas</a>`) : ''}
                </div>` : ''}
                </div>

                ${keluarga.length > 0 ? `
                <div style="margin-bottom:1.5rem;">
                    <div style="font-weight:600;color:var(--color-primary);margin-bottom:0.5rem;font-size:0.9rem;">
                        <i class="fas fa-users"></i> DATA KELUARGA
                    </div>
                    ${field('Pasangan', pasangan?.nama)}
                    ${anak.map((a, i) => field(`Anak ke-${i+1}`, a.nama)).join('')}
                    ${field('Nama Ayah', ayah?.nama)}
                    ${field('Nama Ibu', ibu?.nama)}
                </div>` : ''}

                <div style="text-align:right;margin-top:1rem;">
                    <button onclick="karyawanManager.openModal('${p.id}');document.getElementById('modal-detail-karyawan').style.display='none';"
                        class="btn-primary" style="font-size:0.85rem;">
                        <i class="fas fa-edit"></i> Edit Data
                    </button>
                </div>
            `;

            document.getElementById('modal-detail-karyawan').style.display = 'flex';
        } catch (e) {
            console.error('Error view detail:', e);
            // [PERBAIKAN] Karena modal sekarang SUDAH dibuka lebih dulu
            // (berisi skeleton), kalau requestnya gagal modal itu harus
            // ditutup lagi & dikabarkan - kalau tidak, admin akan melihat
            // placeholder berdenyut yang menggantung selamanya tanpa
            // penjelasan apa pun.
            if (reqToken === this._detailReqToken) {
                if (modal) modal.style.display = 'none';
                toast.error('Gagal memuat detail karyawan. Coba lagi.');
            }
        }
    },

    // [TAMBAHAN] Tombol +/- di kartu "Kuota Cuti/Thn" & "Kuota Izin
    // Harian/Thn" pada modal Detail Karyawan (khusus halaman Admin "Data
    // Karyawan" ini). Mengubah KUOTA (jatah tahunan) karyawan yang
    // bersangkutan lewat updateKuotaKaryawan() (Karyawan.gs) - begitu
    // kuota berkurang, "Sisa" ikut otomatis berkurang juga di sisi
    // karyawan (badge "Sisa Izin Harian" di halaman Izin karyawan &
    // "Sisa Cuti" di halaman Request Cuti karyawan sama-sama dihitung dari
    // backend yang sama, lihat getLeaveBalance()/getIzinHarianBalance()).
    // Tidak pernah boleh turun di bawah 0.
    async adjustKuota(id, jenis, delta) {
        const cache = this._kuotaCache && this._kuotaCache[id];
        if (!cache) return;

        const key = jenis === 'cuti' ? 'kuotaCutiTahunan' : 'kuotaIzinHarianTahunan';
        const terpakaiKey = jenis === 'cuti' ? 'terpakaiCuti' : 'terpakaiIzinHarian';
        const kuotaLabel = jenis === 'cuti' ? 'Cuti Tahunan' : 'Izin Harian';

        const kuotaLama = cache[key] || 0;
        const kuotaBaru = Math.max(0, kuotaLama + delta);
        if (kuotaBaru === kuotaLama) return; // sudah 0, tombol "-" tidak ngapa-ngapain

        try {
            const result = await api.updateKuotaKaryawan(id, { [key]: kuotaBaru });
            if (!result.success) {
                toast.error(result.error || `Gagal mengubah Kuota ${kuotaLabel}`);
                return;
            }

            cache[key] = kuotaBaru;
            const sisaBaru = kuotaBaru - (cache[terpakaiKey] || 0);

            const kuotaEl = document.getElementById(jenis === 'cuti' ? 'kartu-kuota-cuti-value' : 'kartu-kuota-izin-value');
            const sisaEl  = document.getElementById(jenis === 'cuti' ? 'kartu-sisa-cuti-value' : 'kartu-sisa-izin-value');
            if (kuotaEl) { if ('value' in kuotaEl) kuotaEl.value = kuotaBaru; else kuotaEl.textContent = kuotaBaru; }
            if (sisaEl) sisaEl.textContent = sisaBaru;

            toast.success(`Kuota ${kuotaLabel} diubah menjadi ${kuotaBaru} hari.`);
        } catch (e) {
            console.error(`Gagal mengubah Kuota ${kuotaLabel}:`, e);
            toast.error(`Terjadi kesalahan saat mengubah Kuota ${kuotaLabel}`);
        }
    },

    // [TAMBAHAN] Isi kuota langsung dengan mengetik angkanya (mis. ganti 12
    // jadi 5) di kartu "Kuota Cuti/Thn" & "Kuota Izin Harian/Thn" pada
    // modal Detail Karyawan - alternatif dari tombol +/- (adjustKuota) dan
    // memakai endpoint yang sama (updateKuotaKaryawan). Harus bilangan bulat
    // >= 0; kalau tidak valid atau gagal disimpan, angka dikembalikan ke
    // nilai sebelumnya.
    async setKuota(id, jenis, rawValue) {
        const cache = this._kuotaCache && this._kuotaCache[id];
        if (!cache) return;

        const key = jenis === 'cuti' ? 'kuotaCutiTahunan' : 'kuotaIzinHarianTahunan';
        const terpakaiKey = jenis === 'cuti' ? 'terpakaiCuti' : 'terpakaiIzinHarian';
        const kuotaLabel = jenis === 'cuti' ? 'Cuti Tahunan' : 'Izin Harian';
        const kuotaEl = document.getElementById(jenis === 'cuti' ? 'kartu-kuota-cuti-value' : 'kartu-kuota-izin-value');
        const sisaEl  = document.getElementById(jenis === 'cuti' ? 'kartu-sisa-cuti-value' : 'kartu-sisa-izin-value');

        const kuotaLama = cache[key] || 0;
        const teks = String(rawValue).trim();
        const kuotaBaru = Number(teks);

        if (teks === '' || !Number.isInteger(kuotaBaru) || kuotaBaru < 0) {
            toast.error('Kuota harus berupa angka bulat 0 atau lebih.');
            if (kuotaEl) kuotaEl.value = kuotaLama;
            return;
        }
        if (kuotaBaru === kuotaLama) return;

        if (kuotaEl) kuotaEl.disabled = true;
        try {
            const result = await api.updateKuotaKaryawan(id, { [key]: kuotaBaru });
            if (!result.success) {
                toast.error(result.error || `Gagal mengubah Kuota ${kuotaLabel}`);
                if (kuotaEl) kuotaEl.value = kuotaLama;
                return;
            }

            cache[key] = kuotaBaru;
            const sisaBaru = kuotaBaru - (cache[terpakaiKey] || 0);
            if (kuotaEl) kuotaEl.value = kuotaBaru;
            if (sisaEl) sisaEl.textContent = sisaBaru;

            toast.success(`Kuota ${kuotaLabel} diubah menjadi ${kuotaBaru} hari.`);
        } catch (e) {
            console.error(`Gagal mengubah Kuota ${kuotaLabel}:`, e);
            toast.error(`Terjadi kesalahan saat mengubah Kuota ${kuotaLabel}`);
            if (kuotaEl) kuotaEl.value = kuotaLama;
        } finally {
            if (kuotaEl) kuotaEl.disabled = false;
        }
    },

    async deleteKaryawan(id) {
        const p = this.karyawanList.find(p => String(p.id) === String(id));
        this._confirmDelete(
            'Hapus Karyawan?',
            `Hapus karyawan "${p?.nama || id}"? Data ini tidak dapat dikembalikan.`,
            async () => {
                try {
                    const result = await api.deleteKaryawan(id);
                    if (result.success) {
                        toast.success('Karyawan berhasil dihapus');
                        await this.loadKaryawan();
                    } else {
                        toast.error(result.error || 'Gagal menghapus');
                    }
                } catch (e) {
                    toast.error('Terjadi kesalahan');
                }
            },
            true // tampilkan loading di tombol Hapus sampai proses selesai
        );
    },

    // Modal konfirmasi hapus bergaya sama dengan modal lain di aplikasi ini
    // (menggantikan confirm() bawaan browser yang tampilannya polos/kaku).
    // Dipakai lewat: this._confirmDelete(judul, pesan, async () => { ...aksi hapus... })
    _confirmDelete(title, message, onConfirm, denganLoading) {
        document.getElementById('modal-confirm-danger-title').textContent = title;
        document.getElementById('modal-confirm-danger-message').textContent = message;

        const btn = document.getElementById('modal-confirm-danger-btn');
        // Ganti listener lama dulu (clone node) supaya tidak numpuk kalau
        // modal ini dipakai berkali-kali untuk aksi hapus yang berbeda-beda.
        const newBtn = btn.cloneNode(true);
        // PENTING: cloneNode() ikut menyalin atribut "disabled" apa adanya.
        // Kalau sebelumnya modal ini pernah dipakai dan tombolnya sempat
        // di-disable (baris di bawah, biar tidak keklik dobel), clone
        // berikutnya bakal ikut lahir dalam keadaan disabled - dan tombol
        // yang sudah disabled tidak akan pernah memicu event click lagi
        // sama sekali. Makanya "Hapus" berhenti berfungsi setelah dipakai
        // sekali. Reset eksplisit di sini supaya selalu aktif tiap dibuka.
        newBtn.disabled = false;
        btn.parentNode.replaceChild(newBtn, btn);
        newBtn.innerHTML = '<i class="fas fa-trash-alt"></i> Hapus'; // pulihkan bila sebelumnya berisi spinner
        const batal = newBtn.previousElementSibling;
        if (batal) batal.disabled = false;
        newBtn.addEventListener('click', async () => {
            newBtn.disabled = true;
            if (!denganLoading) {
                this._closeConfirmDangerModal();
                await onConfirm();
                return;
            }
            // Dialog tetap terbuka dengan spinner; Batal dikunci karena penghapusan sudah berjalan.
            newBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Menghapus…';
            if (batal) batal.disabled = true;
            try {
                await onConfirm();
            } finally {
                this._closeConfirmDangerModal();
            }
        });

        document.getElementById('modal-confirm-danger').style.display = 'flex';
    },

    _closeConfirmDangerModal() {
        document.getElementById('modal-confirm-danger').style.display = 'none';
    },

    closeModal() {
        document.getElementById('modal-karyawan').style.display = 'none';
        this.editingId = null;
    },

    _esc(str) {
        return String(str || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    },

    /**
     * Ubah berbagai format link share Google Drive (.../view?usp=sharing,
     * open?id=..., uc?id=..., dst) menjadi format ".../preview" yang bisa
     * ditanam di <iframe> (format lain sering diblokir Google karena
     * X-Frame-Options). Balikin null kalau bukan link Drive yang valid.
     */
    normalizeDriveLink(url) {
        if (!url) return '';
        const trimmed = url.trim();
        if (!trimmed) return '';

        let fileId = null;
        let m = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
        if (m) fileId = m[1];
        if (!fileId) {
            m = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
            if (m) fileId = m[1];
        }
        if (!fileId) return null;

        return `https://drive.google.com/file/d/${fileId}/preview`;
    },

    // Format "yyyy-mm-dd" ke "dd/mm/yyyy" untuk tampilan tabel Riwayat Mutasi
    _formatTanggalID(dateStr) {
        if (!dateStr) return '';
        const parts = String(dateStr).split('-');
        if (parts.length !== 3) return dateStr;
        const [y, m, d] = parts;
        return `${d}/${m}/${y}`;
    },

    // ========== TAB PENDIDIKAN (Admin - Edit Karyawan) ==========

    async loadRiwayatPendidikanAdmin(karyawanId) {
        try {
            const result = await api.getRiwayatPendidikan(karyawanId);
            this.riwayatPendidikanKaryawan = (result.success && result.data) ? result.data : [];
        } catch (e) {
            console.error('Error load riwayat pendidikan:', e);
            this.riwayatPendidikanKaryawan = [];
        }
        this.renderRiwayatPendidikanAdmin();
    },

    renderRiwayatPendidikanAdmin() {
        const container = document.getElementById('k-pendidikan-list');
        if (!container) return;

        if (this.riwayatPendidikanKaryawan.length === 0) {
            container.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;">Belum ada riwayat pendidikan yang disimpan.</p>';
            return;
        }

        container.innerHTML = this.riwayatPendidikanKaryawan.map(r => `
            <div style="border:1px solid var(--border-color);border-radius:8px;padding:1.25rem;margin-bottom:1rem;">
                <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
                    <div style="min-width:0;">
                        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
                            <span style="background:var(--color-primary);color:#fff;font-size:0.75rem;font-weight:700;padding:2px 10px;border-radius:20px;">${this._esc(r.jenjang)}</span>
                            <span style="font-weight:600;font-size:1.05rem;">${this._esc(r.namaSekolah)}</span>
                        </div>
                        <div style="font-size:0.85rem;color:var(--text-muted);margin-bottom:4px;">
                            ${r.jurusan ? this._esc(r.jurusan) + ' &middot; ' : ''}Lulus ${this._esc(r.tahunLulus || '-')}
                            ${r.nomorIjazah ? ' &middot; No. Ijazah: ' + this._esc(r.nomorIjazah) : ''}
                        </div>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0;">
                        <button type="button" onclick="karyawanManager.editRiwayatPendidikanAdmin('${r.id}')"
                            style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:8px 12px;border-radius:6px;cursor:pointer;font-size:0.85rem;">
                            <i class="fas fa-pen"></i>
                        </button>
                        <button type="button" onclick="karyawanManager.deleteRiwayatPendidikanAdmin('${r.id}')"
                            style="background:#EF4444;color:#fff;border:none;padding:8px 12px;border-radius:6px;cursor:pointer;font-size:0.85rem;">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                </div>
                ${(r.fileIjazahUrl || r.fileTranskripUrl) ? `
                <div style="margin-top:1rem;padding-top:1rem;border-top:1px solid var(--border-color);">
                    <div style="font-weight:600;font-size:0.85rem;margin-bottom:8px;">Review Dokumen - ${this._esc(r.jenjang)} ${this._esc(r.namaSekolah)}</div>
                    <div style="display:flex;gap:12px;flex-wrap:wrap;">
                        <div style="flex:1;min-width:260px;">
                            <label style="font-size:0.8rem;color:var(--text-muted);display:block;margin-bottom:4px;">Dokumen Ijazah</label>
                            <div style="position:relative;height:340px;border:1px solid var(--border-color);border-radius:8px;overflow:hidden;background:var(--bg-secondary,#f8f9fa);">
                                ${r.fileIjazahUrl
                                    ? `<iframe src="${this._esc(r.fileIjazahUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
                                    : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark" style="font-size:1.5rem;"></i><span style="font-size:0.8rem;">Belum ada link Ijazah</span></div>`}
                            </div>
                        </div>
                        <div style="flex:1;min-width:260px;">
                            <label style="font-size:0.8rem;color:var(--text-muted);display:block;margin-bottom:4px;">Dokumen Transkrip Nilai</label>
                            <div style="position:relative;height:340px;border:1px solid var(--border-color);border-radius:8px;overflow:hidden;background:var(--bg-secondary,#f8f9fa);">
                                ${r.fileTranskripUrl
                                    ? `<iframe src="${this._esc(r.fileTranskripUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
                                    : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark" style="font-size:1.5rem;"></i><span style="font-size:0.8rem;">Belum ada link Transkrip Nilai</span></div>`}
                            </div>
                        </div>
                    </div>
                </div>
                ` : `<div style="margin-top:8px;"><span style="color:var(--text-muted);font-size:0.8rem;font-style:italic;">Belum ada link Ijazah/Transkrip</span></div>`}
            </div>
        `).join('');
    },

    editRiwayatPendidikanAdmin(id) {
        const r = this.riwayatPendidikanKaryawan.find(x => String(x.id) === String(id));
        if (!r) return;

        document.getElementById('k-pdk-id').value               = r.id;
        document.getElementById('k-pdk-jenjang').value           = r.jenjang || '';
        document.getElementById('k-pdk-jurusan').value           = r.jurusan || '';
        document.getElementById('k-pdk-namaSekolah').value       = r.namaSekolah || '';
        document.getElementById('k-pdk-nomorIjazah').value       = r.nomorIjazah || '';
        document.getElementById('k-pdk-tahunLulus').value        = r.tahunLulus || '';
        document.getElementById('k-pdk-tanggalLulus').value      = r.tanggalLulus || '';
        document.getElementById('k-pdk-gelarDepan').value        = r.gelarDepan || '';
        document.getElementById('k-pdk-gelarBelakang').value     = r.gelarBelakang || '';

        document.getElementById('k-pdk-ijazah-url').value    = r.fileIjazahUrl || '';
        document.getElementById('k-pdk-transkrip-url').value = r.fileTranskripUrl || '';

        document.getElementById('k-pendidikan-form-title').innerHTML = '<i class="fas fa-graduation-cap"></i> Edit Riwayat Pendidikan';
        document.getElementById('k-pdk-btn-batal').style.display = 'inline-flex';

        document.getElementById('modal-k-pendidikan-form').style.display = 'flex';
    },

    openPendidikanModalAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }
        this.resetPendidikanFormAdmin();
        document.getElementById('modal-k-pendidikan-form').style.display = 'flex';
    },

    closePendidikanModalAdmin() {
        document.getElementById('modal-k-pendidikan-form').style.display = 'none';
    },

    resetPendidikanFormAdmin() {
        document.getElementById('k-pdk-id').value = '';
        document.getElementById('k-pdk-jenjang').value = '';
        document.getElementById('k-pdk-jurusan').value = '';
        document.getElementById('k-pdk-namaSekolah').value = '';
        document.getElementById('k-pdk-nomorIjazah').value = '';
        document.getElementById('k-pdk-tahunLulus').value = '';
        document.getElementById('k-pdk-tanggalLulus').value = '';
        document.getElementById('k-pdk-gelarDepan').value = '';
        document.getElementById('k-pdk-gelarBelakang').value = '';
        document.getElementById('k-pdk-ijazah-url').value = '';
        document.getElementById('k-pdk-transkrip-url').value = '';

        document.getElementById('k-pendidikan-form-title').innerHTML = '<i class="fas fa-graduation-cap"></i> Tambah Riwayat Pendidikan';
        document.getElementById('k-pdk-btn-batal').style.display = 'none';
    },

    async saveRiwayatPendidikanAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }

        const id           = document.getElementById('k-pdk-id').value;
        const jenjang       = document.getElementById('k-pdk-jenjang').value;
        const namaSekolah   = document.getElementById('k-pdk-namaSekolah').value.trim();

        if (!jenjang) { toast.error('Pilih jenjang pendidikan terlebih dahulu!'); return; }
        if (!namaSekolah) { toast.error('Nama sekolah/institusi wajib diisi!'); return; }

        const rawIjazahUrl    = document.getElementById('k-pdk-ijazah-url').value.trim();
        const rawTranskripUrl = document.getElementById('k-pdk-transkrip-url').value.trim();

        const fileIjazahUrl    = rawIjazahUrl ? this.normalizeDriveLink(rawIjazahUrl) : '';
        const fileTranskripUrl = rawTranskripUrl ? this.normalizeDriveLink(rawTranskripUrl) : '';

        if (rawIjazahUrl && !fileIjazahUrl) { toast.error('Link Ijazah bukan link Google Drive yang valid! Pastikan link dari "Get link" / "Bagikan" di Drive.'); return; }
        if (rawTranskripUrl && !fileTranskripUrl) { toast.error('Link Transkrip Nilai bukan link Google Drive yang valid! Pastikan link dari "Get link" / "Bagikan" di Drive.'); return; }

        const data = {
            id:                 id || undefined,
            userId:             this.editingId,
            jenjang,
            jurusan:            document.getElementById('k-pdk-jurusan').value.trim(),
            namaSekolah,
            nomorIjazah:        document.getElementById('k-pdk-nomorIjazah').value.trim(),
            tahunLulus:         document.getElementById('k-pdk-tahunLulus').value.trim(),
            tanggalLulus:       document.getElementById('k-pdk-tanggalLulus').value,
            gelarDepan:         document.getElementById('k-pdk-gelarDepan').value.trim(),
            gelarBelakang:      document.getElementById('k-pdk-gelarBelakang').value.trim(),
            fileIjazahUrl,
            fileTranskripUrl
        };

        try {
            const result = await api.saveRiwayatPendidikan(data);
            if (!result.success) {
                toast.error(result.error || 'Gagal menyimpan riwayat pendidikan');
                return;
            }

            toast.success('Riwayat pendidikan berhasil disimpan!');
            this.resetPendidikanFormAdmin();
            this.closePendidikanModalAdmin();
            await this.loadRiwayatPendidikanAdmin(this.editingId);
        } catch (e) {
            console.error('Error simpan riwayat pendidikan:', e);
            toast.error('Terjadi kesalahan saat menyimpan riwayat pendidikan');
        }
    },

    async deleteRiwayatPendidikanAdmin(id) {
        if (!confirm('Hapus riwayat pendidikan ini? (Link Ijazah/Transkrip hanya dihapus dari aplikasi, file aslinya di Google Drive tidak terhapus)')) return;
        try {
            const result = await api.deleteRiwayatPendidikan(id);
            if (result.success) {
                toast.success('Riwayat pendidikan dihapus');
                await this.loadRiwayatPendidikanAdmin(this.editingId);
            } else {
                toast.error(result.error || 'Gagal menghapus');
            }
        } catch (e) {
            toast.error('Terjadi kesalahan');
        }
    },

    // ========== TAB KENAIKAN GAJI BERKALA / KGB (Admin - Edit Karyawan) ==========

    async loadRiwayatKgbAdmin(karyawanId) {
        try {
            const result = await api.getRiwayatKgb(karyawanId);
            this.riwayatKgbKaryawan = (result.success && result.data) ? result.data : [];
        } catch (e) {
            console.error('Error load riwayat KGB:', e);
            this.riwayatKgbKaryawan = [];
        }
        this.renderRiwayatKgbAdmin();
    },

    renderRiwayatKgbAdmin() {
        const tbody = document.getElementById('k-kgb-list');
        if (!tbody) return;

        if (this.riwayatKgbKaryawan.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:2rem;color:var(--text-muted);">Belum ada riwayat Kenaikan Gaji Berkala yang disimpan.</td></tr>';
            return;
        }

        tbody.innerHTML = this.riwayatKgbKaryawan.map(r => `
            <tr>
                <td style="padding:10px 12px;">${this._esc(r.nomorSurat || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(this._formatTanggalID(r.tmtKgb) || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(this._formatMasaKerja(r.masaKerjaTahun, r.masaKerjaBulan))}</td>
                <td style="padding:10px 12px;">
                    ${r.fileDokumenUrl
                        ? `<button type="button" onclick="window.open('${r.fileDokumenUrl}', '_blank')" style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:6px 12px;border-radius:6px;cursor:pointer;font-size:0.8rem;white-space:nowrap;"><i class="fas fa-download"></i> Unduh</button>`
                        : `<span style="color:var(--text-muted);font-size:0.8rem;font-style:italic;">Belum ada</span>`}
                </td>
                <td style="padding:10px 12px;">
                    <button type="button" onclick="karyawanManager.editRiwayatKgbAdmin('${r.id}')" style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:6px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;margin-right:4px;"><i class="fas fa-pen"></i></button>
                    <button type="button" onclick="karyawanManager.deleteRiwayatKgbAdmin('${r.id}')" style="background:#EF4444;color:#fff;border:none;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;"><i class="fas fa-trash"></i></button>
                </td>
            </tr>
        `).join('');
    },

    // Gabungkan Masa Kerja (Tahun) + (Bulan) jadi 1 teks ringkas utk kolom tabel
    _formatMasaKerja(tahun, bulan) {
        const t = parseInt(tahun, 10) || 0;
        const b = parseInt(bulan, 10) || 0;
        if (!t && !b) return '-';
        const parts = [];
        if (t) parts.push(`${t} Tahun`);
        if (b) parts.push(`${b} Bulan`);
        return parts.join(' ');
    },

    openKgbModalAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }
        this.resetKgbFormAdmin();
        document.getElementById('modal-k-kgb-form').style.display = 'flex';
    },

    closeKgbModalAdmin() {
        document.getElementById('modal-k-kgb-form').style.display = 'none';
    },

    editRiwayatKgbAdmin(id) {
        const r = this.riwayatKgbKaryawan.find(x => String(x.id) === String(id));
        if (!r) return;

        document.getElementById('k-kgb-id').value             = r.id;
        document.getElementById('k-kgb-nomorSurat').value      = r.nomorSurat || '';
        document.getElementById('k-kgb-tmtKgb').value          = r.tmtKgb || '';
        document.getElementById('k-kgb-tanggalSurat').value    = r.tanggalSurat || '';
        document.getElementById('k-kgb-masaKerjaTahun').value  = r.masaKerjaTahun || '';
        document.getElementById('k-kgb-masaKerjaBulan').value  = r.masaKerjaBulan || '';
        document.getElementById('k-kgb-gajiPokokBaru').value   = r.gajiPokokBaru || '';
        document.getElementById('k-kgb-dokumen-url').value     = r.fileDokumenUrl || '';
        if (window.kgb) kgb.riwayatMuatEdit('k-kgb', r.pengajuanId);

        document.getElementById('k-kgb-form-title').innerHTML = '<i class="fas fa-money-bill-trend-up"></i> Edit Kenaikan Gaji Berkala';
        document.getElementById('k-kgb-btn-batal').style.display = 'inline-flex';

        this.updateKgbPreviewAdmin();
        document.getElementById('modal-k-kgb-form').style.display = 'flex';
    },

    resetKgbFormAdmin() {
        document.getElementById('k-kgb-id').value = '';
        document.getElementById('k-kgb-nomorSurat').value = '';
        document.getElementById('k-kgb-tmtKgb').value = '';
        document.getElementById('k-kgb-tanggalSurat').value = '';
        document.getElementById('k-kgb-masaKerjaTahun').value = '';
        document.getElementById('k-kgb-masaKerjaBulan').value = '';
        document.getElementById('k-kgb-gajiPokokBaru').value = '';
        document.getElementById('k-kgb-dokumen-url').value = '';
        if (window.kgb) kgb.riwayatReset('k-kgb', this.editingId);

        document.getElementById('k-kgb-form-title').innerHTML = '<i class="fas fa-money-bill-trend-up"></i> Tambah Kenaikan Gaji Berkala';
        document.getElementById('k-kgb-btn-batal').style.display = 'none';
        this.updateKgbPreviewAdmin();
    },

    updateKgbPreviewAdmin() {
        const container = document.getElementById('k-kgb-dokumen-preview');
        if (!container) return;
        const rawUrl = document.getElementById('k-kgb-dokumen-url').value;
        const previewUrl = this.normalizeDriveLink(rawUrl);

        container.innerHTML = previewUrl
            ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
            : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark" style="font-size:1.5rem;"></i><span style="font-size:0.8rem;">${rawUrl ? 'Link Google Drive tidak valid' : 'Belum ada link dokumen'}</span></div>`;
    },

    async saveRiwayatKgbAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }

        const id         = document.getElementById('k-kgb-id').value;
        const nomorSurat = document.getElementById('k-kgb-nomorSurat').value.trim();

        if (!nomorSurat) { toast.error('Nomor surat wajib diisi!'); return; }

        const rawDokumenUrl = document.getElementById('k-kgb-dokumen-url').value.trim();
        const fileDokumenUrl = rawDokumenUrl ? this.normalizeDriveLink(rawDokumenUrl) : '';

        if (rawDokumenUrl && !fileDokumenUrl) { toast.error('Link Dokumen KGB bukan link Google Drive yang valid! Pastikan link dari "Get link" / "Bagikan" di Drive.'); return; }

        const data = {
            id:             id || undefined,
            userId:         this.editingId,
            nomorSurat,
            tmtKgb:         document.getElementById('k-kgb-tmtKgb').value,
            tanggalSurat:   document.getElementById('k-kgb-tanggalSurat').value,
            masaKerjaTahun: document.getElementById('k-kgb-masaKerjaTahun').value.trim(),
            masaKerjaBulan: document.getElementById('k-kgb-masaKerjaBulan').value.trim(),
            gajiPokokBaru:  document.getElementById('k-kgb-gajiPokokBaru').value.trim(),
            pengajuanId:    document.getElementById('k-kgb-pengajuanId').value,
            fileDokumenUrl
        };

        try {
            const result = await api.saveRiwayatKgb(data);
            if (!result.success) {
                toast.error(result.error || 'Gagal menyimpan Kenaikan Gaji Berkala');
                return;
            }

            toast.success('Kenaikan Gaji Berkala berhasil disimpan!');
            this.resetKgbFormAdmin();
            this.closeKgbModalAdmin();
            await this.loadRiwayatKgbAdmin(this.editingId);
        } catch (e) {
            console.error('Error simpan riwayat KGB:', e);
            toast.error('Terjadi kesalahan saat menyimpan Kenaikan Gaji Berkala');
        }
    },

    async deleteRiwayatKgbAdmin(id) {
        if (!confirm('Hapus riwayat Kenaikan Gaji Berkala ini? (Link dokumen hanya dihapus dari aplikasi, file aslinya di Google Drive tidak terhapus)')) return;
        try {
            const result = await api.deleteRiwayatKgb(id);
            if (result.success) {
                toast.success('Riwayat Kenaikan Gaji Berkala dihapus');
                await this.loadRiwayatKgbAdmin(this.editingId);
            } else {
                toast.error(result.error || 'Gagal menghapus');
            }
        } catch (e) {
            toast.error('Terjadi kesalahan');
        }
    },

    // ========== TAB GOLONGAN (Admin - Edit Karyawan) ==========

    async loadRiwayatGolonganAdmin(karyawanId) {
        try {
            const result = await api.getRiwayatGolongan(karyawanId);
            this.riwayatGolonganKaryawan = (result.success && result.data) ? result.data : [];
        } catch (e) {
            console.error('Error load riwayat Golongan:', e);
            this.riwayatGolonganKaryawan = [];
        }
        this.renderRiwayatGolonganAdmin();
    },

    renderRiwayatGolonganAdmin() {
        const tbody = document.getElementById('k-golongan-list');
        if (!tbody) return;

        if (this.riwayatGolonganKaryawan.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:2rem;color:var(--text-muted);">Belum ada riwayat Golongan yang disimpan.</td></tr>';
            return;
        }

        tbody.innerHTML = this.riwayatGolonganKaryawan.map(r => `
            <tr>
                <td style="padding:10px 12px;">${this._esc(r.golongan || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(this._formatTanggalID(r.tmtGolongan) || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(r.nomorSK || '-')}</td>
                <td style="padding:10px 12px;">
                    ${r.fileDokumenUrl
                        ? `<button type="button" onclick="window.open('${r.fileDokumenUrl}', '_blank')" style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:6px 12px;border-radius:6px;cursor:pointer;font-size:0.8rem;white-space:nowrap;"><i class="fas fa-download"></i> Unduh</button>`
                        : `<span style="color:var(--text-muted);font-size:0.8rem;font-style:italic;">Belum ada</span>`}
                </td>
                <td style="padding:10px 12px;">
                    <button type="button" onclick="karyawanManager.editRiwayatGolonganAdmin('${r.id}')" style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:6px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;margin-right:4px;"><i class="fas fa-pen"></i></button>
                    <button type="button" onclick="karyawanManager.deleteRiwayatGolonganAdmin('${r.id}')" style="background:#EF4444;color:#fff;border:none;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;"><i class="fas fa-trash"></i></button>
                </td>
            </tr>
        `).join('');
    },

    openGolonganModalAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }
        this.resetGolonganFormAdmin();
        document.getElementById('modal-k-golongan-form').style.display = 'flex';
    },

    closeGolonganModalAdmin() {
        document.getElementById('modal-k-golongan-form').style.display = 'none';
    },

    editRiwayatGolonganAdmin(id) {
        const r = this.riwayatGolonganKaryawan.find(x => String(x.id) === String(id));
        if (!r) return;

        document.getElementById('k-gol-id').value             = r.id;
        document.getElementById('k-gol-golongan').value       = r.golongan || '';
        document.getElementById('k-gol-tmtGolongan').value     = r.tmtGolongan || '';
        document.getElementById('k-gol-jenisKenaikan').value  = r.jenisKenaikan || '';
        document.getElementById('k-gol-nomorSK').value        = r.nomorSK || '';
        document.getElementById('k-gol-masaKerjaTahun').value = r.masaKerjaTahun || '';
        document.getElementById('k-gol-masaKerjaBulan').value = r.masaKerjaBulan || '';
        document.getElementById('k-gol-tanggalSK').value      = r.tanggalSK || '';
        document.getElementById('k-gol-dokumen-url').value    = r.fileDokumenUrl || '';

        document.getElementById('k-gol-form-title').innerHTML = '<i class="fas fa-layer-group"></i> Edit Golongan';
        document.getElementById('k-gol-btn-batal').style.display = 'inline-flex';

        this.updateGolonganPreviewAdmin();
        document.getElementById('modal-k-golongan-form').style.display = 'flex';
    },

    resetGolonganFormAdmin() {
        document.getElementById('k-gol-id').value = '';
        document.getElementById('k-gol-golongan').value = '';
        document.getElementById('k-gol-tmtGolongan').value = '';
        document.getElementById('k-gol-jenisKenaikan').value = '';
        document.getElementById('k-gol-nomorSK').value = '';
        document.getElementById('k-gol-masaKerjaTahun').value = '';
        document.getElementById('k-gol-masaKerjaBulan').value = '';
        document.getElementById('k-gol-tanggalSK').value = '';
        document.getElementById('k-gol-dokumen-url').value = '';

        document.getElementById('k-gol-form-title').innerHTML = '<i class="fas fa-layer-group"></i> Tambah Golongan';
        document.getElementById('k-gol-btn-batal').style.display = 'none';
        this.updateGolonganPreviewAdmin();
    },

    updateGolonganPreviewAdmin() {
        const container = document.getElementById('k-gol-dokumen-preview');
        if (!container) return;
        const rawUrl = document.getElementById('k-gol-dokumen-url').value;
        const previewUrl = this.normalizeDriveLink(rawUrl);

        container.innerHTML = previewUrl
            ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
            : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark" style="font-size:1.5rem;"></i><span style="font-size:0.8rem;">${rawUrl ? 'Link Google Drive tidak valid' : 'Belum ada link dokumen'}</span></div>`;
    },

    async saveRiwayatGolonganAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }

        const id       = document.getElementById('k-gol-id').value;
        const golongan = document.getElementById('k-gol-golongan').value.trim();

        if (!golongan) { toast.error('Golongan wajib diisi!'); return; }

        const rawDokumenUrl = document.getElementById('k-gol-dokumen-url').value.trim();
        const fileDokumenUrl = rawDokumenUrl ? this.normalizeDriveLink(rawDokumenUrl) : '';

        if (rawDokumenUrl && !fileDokumenUrl) { toast.error('Link Dokumen SK Golongan bukan link Google Drive yang valid! Pastikan link dari "Get link" / "Bagikan" di Drive.'); return; }

        const data = {
            id:             id || undefined,
            userId:         this.editingId,
            sumber:         'admin',
            golongan,
            tmtGolongan:    document.getElementById('k-gol-tmtGolongan').value,
            jenisKenaikan:  document.getElementById('k-gol-jenisKenaikan').value,
            nomorSK:        document.getElementById('k-gol-nomorSK').value.trim(),
            masaKerjaTahun: document.getElementById('k-gol-masaKerjaTahun').value.trim(),
            masaKerjaBulan: document.getElementById('k-gol-masaKerjaBulan').value.trim(),
            tanggalSK:      document.getElementById('k-gol-tanggalSK').value,
            fileDokumenUrl
        };

        try {
            const result = await api.saveRiwayatGolongan(data);
            if (!result.success) {
                toast.error(result.error || 'Gagal menyimpan Golongan');
                return;
            }

            toast.success('Golongan berhasil disimpan!');
            if (result.sinkron) { // tab Kekaryawanan ikut berubah, supaya Simpan Perubahan tidak menimpa dengan nilai lama
                document.getElementById('p-golongan').value = result.sinkron.golongan;
                document.getElementById('p-pangkat').value  = result.sinkron.pangkat;
            }
            this.resetGolonganFormAdmin();
            this.closeGolonganModalAdmin();
            await this.loadRiwayatGolonganAdmin(this.editingId);
        } catch (e) {
            console.error('Error simpan riwayat Golongan:', e);
            toast.error('Terjadi kesalahan saat menyimpan Golongan');
        }
    },

    async deleteRiwayatGolonganAdmin(id) {
        if (!confirm('Hapus riwayat Golongan ini? (Link dokumen hanya dihapus dari aplikasi, file aslinya di Google Drive tidak terhapus)')) return;
        try {
            const result = await api.deleteRiwayatGolongan(id, 'admin');
            if (result.success) {
                toast.success('Riwayat Golongan dihapus');
                if (result.sinkron) { // tab Kekaryawanan ikut berubah, supaya Simpan Perubahan tidak menimpa dengan nilai lama
                    document.getElementById('p-golongan').value = result.sinkron.golongan;
                    document.getElementById('p-pangkat').value  = result.sinkron.pangkat;
                }
                await this.loadRiwayatGolonganAdmin(this.editingId);
            } else {
                toast.error(result.error || 'Gagal menghapus');
            }
        } catch (e) {
            toast.error('Terjadi kesalahan');
        }
    },

    // ========== TAB RIWAYAT MUTASI (Admin - Edit Karyawan) ==========

    async loadRiwayatMutasiAdmin(karyawanId) {
        try {
            const result = await api.getRiwayatMutasi(karyawanId);
            this.riwayatMutasiKaryawan = (result.success && result.data) ? result.data : [];
        } catch (e) {
            console.error('Error load riwayat mutasi:', e);
            this.riwayatMutasiKaryawan = [];
        }
        this.renderRiwayatMutasiAdmin();
    },

    renderRiwayatMutasiAdmin() {
        const tbody = document.getElementById('k-mutasi-list');
        if (!tbody) return;

        if (this.riwayatMutasiKaryawan.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-muted);">Belum ada riwayat mutasi yang disimpan.</td></tr>';
            return;
        }

        tbody.innerHTML = this.riwayatMutasiKaryawan.map(r => `
            <tr>
                <td style="padding:10px 12px;">${this._esc(r.nomorSurat || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(this._formatTanggalID(r.tanggalSurat) || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(r.unorAsal || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(r.unorBaru || '-')}</td>
                <td style="padding:10px 12px;">
                    ${r.fileDokumenUrl
                        ? `<button type="button" onclick="window.open('${r.fileDokumenUrl}', '_blank')" style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:6px 12px;border-radius:6px;cursor:pointer;font-size:0.8rem;white-space:nowrap;"><i class="fas fa-download"></i> Unduh</button>`
                        : `<span style="color:var(--text-muted);font-size:0.8rem;font-style:italic;">Belum ada</span>`}
                </td>
                <td style="padding:10px 12px;">
                    <button type="button" onclick="karyawanManager.editRiwayatMutasiAdmin('${r.id}')" style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:6px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;margin-right:4px;"><i class="fas fa-pen"></i></button>
                    <button type="button" onclick="karyawanManager.deleteRiwayatMutasiAdmin('${r.id}')" style="background:#EF4444;color:#fff;border:none;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;"><i class="fas fa-trash"></i></button>
                </td>
            </tr>
        `).join('');
    },

    openMutasiModalAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }
        this.resetMutasiFormAdmin();
        document.getElementById('modal-k-mutasi-form').style.display = 'flex';
    },

    closeMutasiModalAdmin() {
        document.getElementById('modal-k-mutasi-form').style.display = 'none';
    },

    editRiwayatMutasiAdmin(id) {
        const r = this.riwayatMutasiKaryawan.find(x => String(x.id) === String(id));
        if (!r) return;

        document.getElementById('k-mts-id').value           = r.id;
        document.getElementById('k-mts-nomorSurat').value    = r.nomorSurat || '';
        document.getElementById('k-mts-tanggalSurat').value  = r.tanggalSurat || '';
        document.getElementById('k-mts-unorAsal').value      = r.unorAsal || '';
        document.getElementById('k-mts-unorBaru').value      = r.unorBaru || '';
        document.getElementById('k-mts-dokumen-url').value   = r.fileDokumenUrl || '';

        document.getElementById('k-mts-form-title').innerHTML = '<i class="fas fa-right-left"></i> Edit Riwayat Mutasi';
        document.getElementById('k-mts-btn-batal').style.display = 'inline-flex';

        this.updateMutasiPreviewAdmin();
        document.getElementById('modal-k-mutasi-form').style.display = 'flex';
    },

    resetMutasiFormAdmin() {
        document.getElementById('k-mts-id').value = '';
        document.getElementById('k-mts-nomorSurat').value = '';
        document.getElementById('k-mts-tanggalSurat').value = '';
        document.getElementById('k-mts-unorAsal').value = '';
        document.getElementById('k-mts-unorBaru').value = '';
        document.getElementById('k-mts-dokumen-url').value = '';

        document.getElementById('k-mts-form-title').innerHTML = '<i class="fas fa-right-left"></i> Tambah Riwayat Mutasi';
        document.getElementById('k-mts-btn-batal').style.display = 'none';
        this.updateMutasiPreviewAdmin();
    },

    // Update preview dokumen di bawah field link, sama seperti preview di
    // tab Pendidikan (pakai normalizeDriveLink() yang sudah ada) - dipanggil
    // baik saat user mengetik/tempel link (oninput), maupun saat modal
    // dibuka untuk edit data yang sudah ada linknya.
    updateMutasiPreviewAdmin() {
        const container = document.getElementById('k-mts-dokumen-preview');
        if (!container) return;
        const rawUrl = document.getElementById('k-mts-dokumen-url').value;
        const previewUrl = this.normalizeDriveLink(rawUrl);

        container.innerHTML = previewUrl
            ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
            : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark" style="font-size:1.5rem;"></i><span style="font-size:0.8rem;">${rawUrl ? 'Link Google Drive tidak valid' : 'Belum ada link dokumen'}</span></div>`;
    },

    async saveRiwayatMutasiAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }

        const id          = document.getElementById('k-mts-id').value;
        const nomorSurat  = document.getElementById('k-mts-nomorSurat').value.trim();

        if (!nomorSurat) { toast.error('Nomor surat wajib diisi!'); return; }

        const rawDokumenUrl = document.getElementById('k-mts-dokumen-url').value.trim();
        const fileDokumenUrl = rawDokumenUrl ? this.normalizeDriveLink(rawDokumenUrl) : '';

        if (rawDokumenUrl && !fileDokumenUrl) { toast.error('Link Dokumen SK Mutasi bukan link Google Drive yang valid! Pastikan link dari "Get link" / "Bagikan" di Drive.'); return; }

        const data = {
            id:             id || undefined,
            userId:         this.editingId,
            nomorSurat,
            tanggalSurat:   document.getElementById('k-mts-tanggalSurat').value,
            unorAsal:       document.getElementById('k-mts-unorAsal').value.trim(),
            unorBaru:       document.getElementById('k-mts-unorBaru').value.trim(),
            fileDokumenUrl
        };

        try {
            const result = await api.saveRiwayatMutasi(data);
            if (!result.success) {
                toast.error(result.error || 'Gagal menyimpan riwayat mutasi');
                return;
            }

            toast.success('Riwayat mutasi berhasil disimpan!');
            this.resetMutasiFormAdmin();
            this.closeMutasiModalAdmin();
            await this.loadRiwayatMutasiAdmin(this.editingId);
        } catch (e) {
            console.error('Error simpan riwayat mutasi:', e);
            toast.error('Terjadi kesalahan saat menyimpan riwayat mutasi');
        }
    },

    async deleteRiwayatMutasiAdmin(id) {
        if (!confirm('Hapus riwayat mutasi ini? (Link dokumen hanya dihapus dari aplikasi, file aslinya di Google Drive tidak terhapus)')) return;
        try {
            const result = await api.deleteRiwayatMutasi(id);
            if (result.success) {
                toast.success('Riwayat mutasi dihapus');
                await this.loadRiwayatMutasiAdmin(this.editingId);
            } else {
                toast.error(result.error || 'Gagal menghapus');
            }
        } catch (e) {
            toast.error('Terjadi kesalahan');
        }
    },

    // ========== TAB RIWAYAT KARYAWAN (Admin - Edit Karyawan) ==========

    async loadRiwayatKaryawanAdmin(karyawanId) {
        try {
            const result = await api.getRiwayatKaryawan(karyawanId);
            this.riwayatKaryawanKaryawan = (result.success && result.data) ? result.data : [];
        } catch (e) {
            console.error('Error load riwayat karyawan:', e);
            this.riwayatKaryawanKaryawan = [];
        }
        this.renderRiwayatKaryawanAdmin();
    },

    renderRiwayatKaryawanAdmin() {
        const tbody = document.getElementById('k-riwayatkaryawan-list');
        if (!tbody) return;

        // Header kolom "TMT (CAPEG)" ikut menyesuaikan status baris paling
        // baru (baris teratas, sudah terurut dari TMT terbaru) - sama pola
        // dengan js/profile.js.
        const thTmt = document.getElementById('k-rk-th-tmt');
        if (thTmt) {
            const terbaru = this.riwayatKaryawanKaryawan[0];
            thTmt.textContent = (terbaru && terbaru.statusKepegawaian === 'Karyawan') ? 'TMT' : 'TMT CAPEG';
        }

        if (this.riwayatKaryawanKaryawan.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-muted);">Belum ada riwayat karyawan yang disimpan.</td></tr>';
            return;
        }

        tbody.innerHTML = this.riwayatKaryawanKaryawan.map(r => `
            <tr>
                <td style="padding:10px 12px;">${this._esc(r.jenisKepegawaian || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(r.statusKepegawaian || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(this._formatTanggalID(r.tmtCapeg) || '-')}</td>
                <td style="padding:10px 12px;">${this._esc(r.nomorSK || '-')}</td>
                <td style="padding:10px 12px;">
                    ${r.fileDokumenUrl
                        ? `<button type="button" onclick="window.open('${r.fileDokumenUrl}', '_blank')" style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:6px 12px;border-radius:6px;cursor:pointer;font-size:0.8rem;white-space:nowrap;"><i class="fas fa-download"></i> Unduh</button>`
                        : `<span style="color:var(--text-muted);font-size:0.8rem;font-style:italic;">Belum ada</span>`}
                </td>
                <td style="padding:10px 12px;">
                    <button type="button" onclick="karyawanManager.editRiwayatKaryawanAdmin('${r.id}')" style="background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:6px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;margin-right:4px;"><i class="fas fa-pen"></i></button>
                    <button type="button" onclick="karyawanManager.deleteRiwayatKaryawanAdmin('${r.id}')" style="background:#EF4444;color:#fff;border:none;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;"><i class="fas fa-trash"></i></button>
                </td>
            </tr>
        `).join('');
    },

    openRiwayatKaryawanModalAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }
        this.resetRiwayatKaryawanFormAdmin();
        document.getElementById('modal-k-riwayatkaryawan-form').style.display = 'flex';
    },

    closeRiwayatKaryawanModalAdmin() {
        document.getElementById('modal-k-riwayatkaryawan-form').style.display = 'none';
    },

    // Label field-field seputar CAPEG (Nomor SK, Tanggal SK, TMT, Nama
    // Jabatan Mengangkat, Dokumen SK) menyebut "CAPEG" hanya relevan kalau
    // statusnya "Calon Karyawan". Kalau statusnya sudah "Karyawan", kata
    // "CAPEG" di label dihilangkan - tapi field-nya sendiri TETAP tampil
    // dan tetap bisa diisi/disimpan seperti biasa.
    toggleRiwayatKaryawanCapegFieldsAdmin() {
        const status = document.getElementById('k-rk-statusKepegawaian').value;
        const isCapeg = status === 'Calon Karyawan';

        const set = (id, textCapeg, textNonCapeg) => {
            const el = document.getElementById(id);
            if (el) el.textContent = isCapeg ? textCapeg : textNonCapeg;
        };
        set('k-rk-label-nomorSK', 'Nomor Surat Keputusan CAPEG', 'Nomor Surat Keputusan');
        set('k-rk-label-tanggalSK', 'Tanggal SK CAPEG', 'Tanggal SK');
        set('k-rk-label-tmt', 'TMT CAPEG', 'TMT');
        set('k-rk-label-jabatan', 'Nama Jabatan yang Mengangkat CAPEG', 'Nama Jabatan yang Mengangkat');
        set('k-rk-label-dokumen', 'Link Google Drive - Dokumen SK CAPEG', 'Link Google Drive - Dokumen SK');
        const urlInput = document.getElementById('k-rk-dokumen-url');
        if (urlInput) urlInput.placeholder = isCapeg
            ? 'Tempel link share Google Drive Dokumen SK CAPEG di sini'
            : 'Tempel link share Google Drive Dokumen SK di sini';
    },

    editRiwayatKaryawanAdmin(id) {
        const r = this.riwayatKaryawanKaryawan.find(x => String(x.id) === String(id));
        if (!r) return;

        document.getElementById('k-rk-id').value                    = r.id;
        document.getElementById('k-rk-jenisKepegawaian').value       = r.jenisKepegawaian || '';
        document.getElementById('k-rk-statusKepegawaian').value      = r.statusKepegawaian || '';
        document.getElementById('k-rk-nomorSK').value                = r.nomorSK || '';
        document.getElementById('k-rk-tanggalSK').value              = r.tanggalSK || '';
        document.getElementById('k-rk-tmtCapeg').value                = r.tmtCapeg || '';
        document.getElementById('k-rk-namaJabatanMengangkat').value  = r.namaJabatanMengangkat || '';
        document.getElementById('k-rk-dokumen-url').value            = r.fileDokumenUrl || '';

        document.getElementById('k-rk-form-title').innerHTML = '<i class="fas fa-id-card"></i> Edit Riwayat Karyawan';
        document.getElementById('k-rk-btn-batal').style.display = 'inline-flex';

        this.toggleRiwayatKaryawanCapegFieldsAdmin();
        this.updateRiwayatKaryawanPreviewAdmin();
        document.getElementById('modal-k-riwayatkaryawan-form').style.display = 'flex';
    },

    resetRiwayatKaryawanFormAdmin() {
        document.getElementById('k-rk-id').value = '';
        document.getElementById('k-rk-jenisKepegawaian').value = '';
        document.getElementById('k-rk-statusKepegawaian').value = '';
        document.getElementById('k-rk-nomorSK').value = '';
        document.getElementById('k-rk-tanggalSK').value = '';
        document.getElementById('k-rk-tmtCapeg').value = '';
        document.getElementById('k-rk-namaJabatanMengangkat').value = '';
        document.getElementById('k-rk-dokumen-url').value = '';

        document.getElementById('k-rk-form-title').innerHTML = '<i class="fas fa-id-card"></i> Tambah Riwayat Karyawan';
        document.getElementById('k-rk-btn-batal').style.display = 'none';
        this.toggleRiwayatKaryawanCapegFieldsAdmin();
        this.updateRiwayatKaryawanPreviewAdmin();
    },

    updateRiwayatKaryawanPreviewAdmin() {
        const container = document.getElementById('k-rk-dokumen-preview');
        if (!container) return;
        const rawUrl = document.getElementById('k-rk-dokumen-url').value;
        const previewUrl = this.normalizeDriveLink(rawUrl);

        container.innerHTML = previewUrl
            ? `<iframe src="${this._esc(previewUrl)}" style="width:100%;height:100%;border:none;"></iframe>`
            : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:var(--text-muted);"><i class="fas fa-file-circle-xmark" style="font-size:1.5rem;"></i><span style="font-size:0.8rem;">${rawUrl ? 'Link Google Drive tidak valid' : 'Belum ada link dokumen'}</span></div>`;
    },

    async saveRiwayatKaryawanAdmin() {
        if (!this.editingId) { toast.error('Simpan data profil karyawan terlebih dahulu.'); return; }

        const id                = document.getElementById('k-rk-id').value;
        const jenisKepegawaian  = document.getElementById('k-rk-jenisKepegawaian').value;
        const statusKepegawaian = document.getElementById('k-rk-statusKepegawaian').value;

        if (!jenisKepegawaian) { toast.error('Jenis Kepegawaian wajib dipilih!'); return; }
        if (!statusKepegawaian) { toast.error('Status Kepegawaian wajib dipilih!'); return; }

        const rawDokumenUrl = document.getElementById('k-rk-dokumen-url').value.trim();
        const fileDokumenUrl = rawDokumenUrl ? this.normalizeDriveLink(rawDokumenUrl) : '';

        if (rawDokumenUrl && !fileDokumenUrl) { toast.error('Link Dokumen SK bukan link Google Drive yang valid! Pastikan link dari "Get link" / "Bagikan" di Drive.'); return; }

        const data = {
            id:                     id || undefined,
            userId:                 this.editingId,
            jenisKepegawaian,
            statusKepegawaian,
            nomorSK:                document.getElementById('k-rk-nomorSK').value.trim(),
            tanggalSK:              document.getElementById('k-rk-tanggalSK').value,
            tmtCapeg:               document.getElementById('k-rk-tmtCapeg').value,
            namaJabatanMengangkat:  document.getElementById('k-rk-namaJabatanMengangkat').value.trim(),
            fileDokumenUrl
        };

        try {
            const result = await api.saveRiwayatKaryawan(data);
            if (!result.success) {
                toast.error(result.error || 'Gagal menyimpan Riwayat Karyawan');
                return;
            }

            toast.success('Riwayat Karyawan berhasil disimpan!');
            this.resetRiwayatKaryawanFormAdmin();
            this.closeRiwayatKaryawanModalAdmin();
            await this.loadRiwayatKaryawanAdmin(this.editingId);
        } catch (e) {
            console.error('Error simpan riwayat karyawan:', e);
            toast.error('Terjadi kesalahan saat menyimpan Riwayat Karyawan');
        }
    },

    async deleteRiwayatKaryawanAdmin(id) {
        if (!confirm('Hapus riwayat karyawan ini? (Link dokumen hanya dihapus dari aplikasi, file aslinya di Google Drive tidak terhapus)')) return;
        try {
            const result = await api.deleteRiwayatKaryawan(id);
            if (result.success) {
                toast.success('Riwayat Karyawan dihapus');
                await this.loadRiwayatKaryawanAdmin(this.editingId);
            } else {
                toast.error(result.error || 'Gagal menghapus');
            }
        } catch (e) {
            toast.error('Terjadi kesalahan');
        }
    }
};

window.initKaryawan = () => { karyawanManager.init(); };
window.karyawanManager = karyawanManager;

// Pangkat <-> Golongan otomatis di form Data Karyawan (admin). Urutan pilihan keduanya sejajar:
// A/1 = Pegawai Dasar Muda ... D/4 = Staf Utama. Hanya jalan saat admin memilih, data tersimpan tidak diubah.
document.addEventListener('change', (e) => {
    const pasangan = { 'p-golongan': 'p-pangkat', 'p-pangkat': 'p-golongan' }[e.target && e.target.id];
    const lain = pasangan && document.getElementById(pasangan);
    if (lain) lain.selectedIndex = e.target.selectedIndex;
});

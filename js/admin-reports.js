/**
 * Portal Karyawan - Admin Reports
 * Reports and exports for admin
 */

const adminReports = {
    attendanceData: [],
    jurnalData: [],
    leaveData: [],
    leaveQuota: {},
    izinHarianQuota: {},
    filters: {
        attendance: { month: '', name: '', bagian: '', jadwal: '', unitWilayah: '', dateFrom: '', dateTo: '' },
        jurnal: { month: '', employee: '', status: '' },
        leave: { month: '', name: '', type: '', status: '', bagian: '' }
    },

    async initAttendanceReports() {
        if (!auth.isAdmin() && !auth.hasSharedMenu('attendance-reports')) {
            toast.error('Anda tidak memiliki akses!');
            router.navigate('dashboard');
            return;
        }
        await this.loadData();
        this.bindAttendanceEvents();
        this.populateEmployeeFilter();
        this.renderAttendanceReports();
        this._loadKuotaBadges();
        this._muatJadwalWajib(); // [TAMBAHAN 21 Des 2026] Tidak Hadir berbasis jadwal
    },

    // Badge kuota Cuti & Izin Harian per karyawan di Rekap Absensi. Diambil
    // dari server (sudah memperhitungkan kuota override per-karyawan); selagi
    // belum datang / gagal, dipakai hitungan lokal dari loadData().
    async _loadKuotaBadges() {
        try {
            const res = await api.getAllKuotaKaryawan();
            if (res && res.success && res.data && res.data.kuota) {
                this.kuotaServer = res.data.kuota;
                this.renderAttendanceReports();
            }
        } catch (e) { console.error('Gagal memuat kuota karyawan:', e); }
    },

    // [TAMBAHAN 2026-12-18] Badge "Estimasi Potongan Rp ..." per karyawan untuk periode yang sedang ditampilkan
    // (bulan / rentang tanggal Rekap Absensi). Tarif & aturan: lihat PotonganAbsensi di session-status.js.
    _potonganBadgeHtml(emp, month, dateFrom, dateTo, totalTerlambat, totalTidakHadir, rows) {
        if (typeof PotonganAbsensi === 'undefined') return '';
        const cek = (d) => {
            if (month) return d.startsWith(month);
            if (dateFrom && d < dateFrom) return false;
            if (dateTo && d > dateTo) return false;
            return true;
        };
        const id = String(emp.id);
        const sv = this.kuotaServer && this.kuotaServer[id];
        const kuota = sv && sv.izin ? sv.izin.kuota : (this.izinHarianQuota && this.izinHarianQuota.kuota);
        return PotonganAbsensi.badgeHtml(emp, PotonganAbsensi.sesuaikanTRD(emp, {
            terlambat: totalTerlambat,
            tidakHadir: totalTidakHadir,
            keluarKantor: PotonganAbsensi.sesiKeluarKantor(rows, cek),
            izinLebih: PotonganAbsensi.izinLebih(this.rawIzin, id, kuota, cek)
        }, rows, cek, this.shiftTypesConfigFull));
    },

    _kuotaBadgesHtml(empId, small) {
        const id = String(empId);
        const sv = this.kuotaServer && this.kuotaServer[id];
        let cuti, izin;
        if (sv) {
            cuti = sv.cuti; izin = sv.izin;
        } else {
            const lq = this.leaveQuota && this.leaveQuota[id];
            const iq = this.izinHarianQuota;
            if (!lq || !iq) return '';
            cuti = { kuota: 12, terpakai: lq.pakai, sisa: lq.sisa };
            const pi = (iq.total && iq.total[id]) || 0;
            izin = { kuota: iq.kuota, terpakai: pi, sisa: iq.kuota - pi };
        }
        const mk = (ic, label, q) => {
            const habis = q.sisa <= 0;
            const bg = habis ? '#FEE2E2' : '#CCFBF1';
            const fg = habis ? '#B91C1C' : '#0F766E';
            return `<span title="Terpakai ${q.terpakai} dari ${q.kuota} hari tahun ini" style="background:${bg};color:${fg};padding:3px 10px;border-radius:20px;font-weight:500;"><i class="fas ${ic}" style="margin-right:4px;"></i>${label}: ${q.sisa}/${q.kuota}</span>`;
        };
        return mk('fa-umbrella-beach', 'Sisa Cuti', cuti) + mk('fa-file-alt', 'Sisa Izin', izin);
    },

    async initJurnalReports() {
        if (!auth.isAdmin()) {
            toast.error('Anda tidak memiliki akses!');
            router.navigate('dashboard');
            return;
        }
        await this.loadData();
        this.bindJurnalEvents();
        this.populateEmployeeFilter();
        this.renderJurnalReports();
    },

    async initLeaveReports() {
        if (!auth.isApprover() && !auth.hasSharedMenu('leave-reports')) {
            toast.error('Anda tidak memiliki akses!');
            router.navigate('dashboard');
            return;
        }
        await this.loadData();
        this.bindLeaveEvents();
        this.renderLeaveReports();
        this.bindLeaveKuotaEvents();
        this.showLeaveSubTab(this._leaveSubTab || 'rekap');
        this._loadLeaveKuota();
    },

    // =====================================================================
    // [TAMBAHAN 2026-10-19] Sub menu "Kuota Habis" di Rekap Cuti & Izin.
    // Pengganti notifikasi pop-up kuota habis: admin melihat daftar
    // karyawan yang kuota Cuti Tahunan / Izin Harian tahun berjalan-nya
    // sudah habis. Data dari api.getAllKuotaKaryawan() (sudah memperhitungkan
    // kuota override per-karyawan), fallback ke hitungan lokal loadData().
    // "Habis" = sisa <= 0 (sama dengan warna merah badge di Rekap Absensi).
    // =====================================================================
    _leaveSubTab: 'rekap',
    kuotaFilter: { name: '', jenis: 'any', bagian: '' },

    bindLeaveKuotaEvents() {
        if (this._leaveKuotaListenersAttached) {
            this._fillKuotaBagianOptions();
            return;
        }
        this._leaveKuotaListenersAttached = true;

        const bar = document.getElementById('leave-subtabs');
        if (bar) bar.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-leave-tab]');
            if (btn) this.showLeaveSubTab(btn.dataset.leaveTab);
        });

        const nameEl = document.getElementById('leave-kuota-name');
        if (nameEl) nameEl.addEventListener('input', (e) => {
            this.kuotaFilter.name = e.target.value.trim();
            this.renderLeaveKuota();
        });
        const jenisEl = document.getElementById('leave-kuota-jenis');
        if (jenisEl) jenisEl.addEventListener('change', (e) => {
            this.kuotaFilter.jenis = e.target.value;
            this.renderLeaveKuota();
        });
        const bagianEl = document.getElementById('leave-kuota-bagian');
        if (bagianEl) bagianEl.addEventListener('change', (e) => {
            this.kuotaFilter.bagian = e.target.value;
            this.renderLeaveKuota();
        });
        const exp = document.getElementById('btn-export-leave-kuota');
        if (exp) exp.addEventListener('click', () => this.exportLeaveKuota());
        this._fillKuotaBagianOptions();
    },

    _fillKuotaBagianOptions() {
        const sel = document.getElementById('leave-kuota-bagian');
        if (!sel) return;
        const existing = Array.from(sel.options).map(o => o.value);
        [...new Set((this.rawEmployees || []).map(e => e.bagian).filter(b => b && b.trim()))].sort().forEach(b => {
            if (!existing.includes(b)) {
                const opt = document.createElement('option');
                opt.value = b;
                opt.textContent = b;
                sel.appendChild(opt);
            }
        });
    },

    showLeaveSubTab(tab) {
        this._leaveSubTab = tab === 'kuota' ? 'kuota' : 'rekap';
        const isKuota = this._leaveSubTab === 'kuota';
        document.querySelectorAll('#leave-subtabs [data-leave-tab]').forEach(b => {
            b.classList.toggle('active', b.dataset.leaveTab === this._leaveSubTab);
        });
        const rekap = document.getElementById('leave-panel-rekap');
        const kuota = document.getElementById('leave-panel-kuota');
        if (rekap) rekap.style.display = isKuota ? 'none' : '';
        if (kuota) kuota.style.display = isKuota ? '' : 'none';
        // Tombol Export Excel & Cetak di header khusus untuk tab Rekap Pengajuan.
        ['btn-export-leave', 'btn-print-leave'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.style.display = isKuota ? 'none' : '';
        });
        if (isKuota) this.renderLeaveKuota();
    },

    async _loadLeaveKuota() {
        try {
            const res = await api.getAllKuotaKaryawan();
            if (res && res.success && res.data && res.data.kuota) {
                this.kuotaServer = res.data.kuota;
            }
        } catch (e) { console.error('Gagal memuat kuota karyawan:', e); }
        this.renderLeaveKuota();
    },

    // Susun daftar kuota per karyawan (server dulu, fallback hitungan lokal).
    _buildLeaveKuotaRows() {
        return (this.rawEmployees || []).map(emp => {
            const id = String(emp.id);
            const sv = this.kuotaServer && this.kuotaServer[id];
            let cuti, izin;
            if (sv) {
                cuti = sv.cuti; izin = sv.izin;
            } else {
                const lq = this.leaveQuota && this.leaveQuota[id];
                const iq = this.izinHarianQuota;
                if (!lq || !iq) return null;
                cuti = { kuota: 12, terpakai: lq.pakai, sisa: lq.sisa };
                const pi = (iq.total && iq.total[id]) || 0;
                izin = { kuota: iq.kuota, terpakai: pi, sisa: iq.kuota - pi };
            }
            return {
                id,
                name: emp.name || emp.nama || '-',
                position: emp.position || emp.jabatan || '-',
                bagian: emp.bagian || '-',
                cuti, izin,
                cutiHabis: cuti.sisa <= 0,
                izinHabis: izin.sisa <= 0
            };
        }).filter(Boolean);
    },

    _filteredLeaveKuota() {
        const { name, jenis, bagian } = this.kuotaFilter;
        return this._buildLeaveKuotaRows().filter(r => {
            if (name && !String(r.name).toLowerCase().includes(name.toLowerCase())) return false;
            if (bagian && r.bagian !== bagian) return false;
            if (jenis === 'cuti') return r.cutiHabis;
            if (jenis === 'izin') return r.izinHabis;
            if (jenis === 'both') return r.cutiHabis && r.izinHabis;
            if (jenis === 'any') return r.cutiHabis || r.izinHabis;
            return true;
        }).sort((a, b) =>
            ((b.cutiHabis ? 1 : 0) + (b.izinHabis ? 1 : 0)) - ((a.cutiHabis ? 1 : 0) + (a.izinHabis ? 1 : 0)) ||
            String(a.name).localeCompare(String(b.name))
        );
    },

    _kuotaKeterangan(r) {
        const p = [];
        if (r.cutiHabis) p.push('Cuti Tahunan habis');
        if (r.izinHabis) p.push(r.izin.sisa < 0 ? `Izin Harian melebihi kuota (${-r.izin.sisa} hari)` : 'Izin Harian habis');
        return p.length ? p.join(' &bull; ') : 'Masih ada sisa';
    },

    _kuotaCell(q, habis) {
        const bg = habis ? '#FEE2E2' : '#CCFBF1';
        const fg = habis ? '#B91C1C' : '#0F766E';
        return `<span style="background:${bg};color:${fg};padding:3px 10px;border-radius:20px;font-weight:600;white-space:nowrap;">${q.terpakai} / ${q.kuota} hari</span><br><small style="color:var(--text-muted);">Sisa: ${Math.max(0, q.sisa)} hari</small>`;
    },

    renderLeaveKuota() {
        const tbody = document.getElementById('leave-kuota-body');
        const mobile = document.getElementById('leave-kuota-mobile-cards');
        if (!tbody) return;

        const all = this._buildLeaveKuotaRows();
        const cutiHabis = all.filter(r => r.cutiHabis).length;
        const izinHabis = all.filter(r => r.izinHabis).length;
        const anyHabis = all.filter(r => r.cutiHabis || r.izinHabis).length;

        const badge = document.getElementById('leave-kuota-count');
        if (badge) {
            badge.textContent = anyHabis;
            badge.classList.toggle('has', anyHabis > 0);
        }
        const sum = document.getElementById('leave-kuota-summary');
        if (sum) {
            const chip = (bg, fg, t) => `<span style="background:${bg};color:${fg};padding:5px 12px;border-radius:20px;font-weight:600;font-size:0.82rem;">${t}</span>`;
            sum.innerHTML =
                chip('#FEE2E2', '#B91C1C', `<i class="fas fa-umbrella-beach"></i> Cuti Tahunan habis: ${cutiHabis} karyawan`) +
                chip('#FEF3C7', '#B45309', `<i class="fas fa-file-alt"></i> Izin Harian habis: ${izinHabis} karyawan`) +
                chip('#E5E7EB', '#374151', `Tahun ${new Date().getFullYear()}`);
        }

        const data = this._filteredLeaveKuota();
        if (data.length === 0) {
            const msg = all.length === 0 ? 'Memuat data kuota...' : 'Tidak ada karyawan yang sesuai filter';
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-muted);">${msg}</td></tr>`;
            if (mobile) mobile.innerHTML = `<div style="text-align:center;padding:2rem;color:var(--text-muted);">${msg}</div>`;
            return;
        }

        tbody.innerHTML = data.map(r => `
            <tr>
                <td>${this._esc(r.name)}</td>
                <td>${this._esc(r.position)}</td>
                <td>${this._esc(r.bagian)}</td>
                <td>${this._kuotaCell(r.cuti, r.cutiHabis)}</td>
                <td>${this._kuotaCell(r.izin, r.izinHabis)}</td>
                <td>${this._kuotaKeterangan(r)}</td>
            </tr>`).join('');

        if (mobile) mobile.innerHTML = data.map(r => `
            <div class="mobile-card" style="margin-bottom:16px;">
                <div class="mobile-card-header"><span class="mobile-card-title">${this._esc(r.name)}</span></div>
                <div class="mobile-card-row"><span class="mobile-card-label">Jabatan</span><span class="mobile-card-value">${this._esc(r.position)}</span></div>
                <div class="mobile-card-row"><span class="mobile-card-label">Bagian</span><span class="mobile-card-value">${this._esc(r.bagian)}</span></div>
                <div class="mobile-card-row"><span class="mobile-card-label">Cuti Tahunan</span><span class="mobile-card-value">${this._kuotaCell(r.cuti, r.cutiHabis)}</span></div>
                <div class="mobile-card-row"><span class="mobile-card-label">Izin Harian</span><span class="mobile-card-value">${this._kuotaCell(r.izin, r.izinHabis)}</span></div>
                <div class="mobile-card-row"><span class="mobile-card-label">Keterangan</span><span class="mobile-card-value">${this._kuotaKeterangan(r)}</span></div>
            </div>`).join('');
    },

    exportLeaveKuota() {
        const data = this._filteredLeaveKuota();
        if (data.length === 0) {
            toast.warning('Tidak ada data untuk diexport.');
            return;
        }
        const rows = data.map(r => ({
            Nama: r.name,
            Jabatan: r.position,
            Bagian: r.bagian,
            'Cuti Terpakai': r.cuti.terpakai,
            'Cuti Kuota': r.cuti.kuota,
            'Cuti Sisa': Math.max(0, r.cuti.sisa),
            'Izin Terpakai': r.izin.terpakai,
            'Izin Kuota': r.izin.kuota,
            'Izin Sisa': Math.max(0, r.izin.sisa),
            Keterangan: this._kuotaKeterangan(r).replace(/&bull;/g, '-')
        }));
        this.downloadFile('\ufeff' + this.convertToCSV(rows), 'Kuota_Cuti_Izin_Habis.csv', 'text/csv;charset=utf-8');
        toast.success('Data berhasil diexport ke Kuota_Cuti_Izin_Habis.csv');
    },

    // PERBAIKAN PERFORMA (24 September 2026): hitung rentang tanggal
    // fetch attendance dari kombinasi filter Bulan + Dari/Sampai Tanggal
    // (this.filters.attendance) - dipakai loadData() (fetch pertama) dan
    // _reloadAttendanceReports() (saat filter diganti), supaya Rekap
    // TIDAK lagi dump seluruh koleksi Firestore tiap dibuka/tiap ganti
    // filter. Semantiknya SAMA dengan _applyAttendanceDateFilters() di
    // bawah (Bulan & Dari-Sampai Tanggal digabung AND) - cuma di sini
    // rentangnya dihitung SEBELUM fetch (bukan menyaring sesudahnya).
    // Balik {from:'', to:''} kalau admin sengaja kosongkan SEMUA filter
    // tanggal ("Semua Bulan") - pemanggil lalu jatuh ke getAllAttendance()
    // (dump penuh, seperti sebelumnya).
    _attendanceFetchRange() {
        const { month, dateFrom, dateTo } = this.filters.attendance;
        let from = dateFrom || '';
        let to = dateTo || '';
        if (month) {
            const [y, m] = month.split('-');
            const monthStart = `${y}-${m}-01`;
            const lastDay = new Date(parseInt(y, 10), parseInt(m, 10), 0).getDate();
            const monthEnd = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;
            from = from && from > monthStart ? from : monthStart;
            to = to && to < monthEnd ? to : monthEnd;
        }
        return { from, to };
    },

    // PERBAIKAN PERFORMA (24 September 2026): bungkus pemilihan
    // getAttendanceReports() (rentang terbatas) vs getAllAttendance()
    // (dump penuh, "Semua Bulan") lewat _attendanceFetchRange() di atas -
    // dipakai loadData() & _reloadAttendanceReports() supaya logikanya
    // tidak dobel di 2 tempat.
    async _fetchAttendanceForFilters() {
        const range = this._attendanceFetchRange();
        return (range.from || range.to)
            ? api.getAttendanceReports(range.from, range.to)
            : api.getAllAttendance();
    },

    async loadData() {
        let employees = [];
        let jurnals = [];
        let leaves = [];
        let izinList = [];
        let attendances = [];

        // Default filter Bulan Rekap Absensi ke bulan berjalan DI SINI
        // (sebelum fetch attendance mulai), BUKAN di bindAttendanceEvents()
        // seperti sebelumnya - urutan lama membuat default itu baru
        // terpasang SETELAH loadData() selesai fetch, jadi fetch pertama
        // tetap dump semua histori walau tampilan akhirnya cuma
        // menampilkan bulan berjalan (penyaringannya baru terjadi
        // belakangan, di sisi render). Hanya sekali (guard
        // _attendanceMonthDefaulted) supaya admin yang sengaja
        // mengosongkan filter ke "Semua Bulan" tidak diisi ulang paksa
        // tiap loadData() terpanggil lagi (mis. pindah ke tab Jurnal lalu
        // balik lagi ke Rekap Absensi).
        if (!this._attendanceMonthDefaulted) {
            this._attendanceMonthDefaulted = true;
            const now = new Date();
            this.filters.attendance.month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        }

        const [empResult, jurnalResult, leaveResult, izinResult, attResult, oorResult, oowResult, settingsResult] = await Promise.allSettled([
            api.getEmployees(),
            api.getAllJournals(),
            api.getAllLeaves(),
            api.getAllIzin(),
            this._fetchAttendanceForFilters(),
            api.getAllOutOfRadiusReports(),
            api.getAllOutOfWilayahReports(),
            api.getSettings()
        ]);

        const pick = (settled, label) => {
            if (settled.status === 'fulfilled' && settled.value && settled.value.success !== false) {
                return settled.value.data || [];
            }
            console.error(`Gagal memuat ${label}:`, settled.reason || settled.value?.error);
            return [];
        };

        employees = pick(empResult, 'employees');
        jurnals = pick(jurnalResult, 'jurnals');
        leaves = pick(leaveResult, 'leaves');
        izinList = pick(izinResult, 'izin');
        attendances = pick(attResult, 'attendance');

        // Lookup laporan luar-radius per userId+date+type, dipakai
        // renderAttendanceReports() untuk menandai jam yang bersangkutan
        // dengan "(Luar Radius + Catatan)".
        const oorReports = pick(oorResult, 'laporan luar radius');
        this.outOfRadiusMap = {};
        // [PERBAIKAN] Simpan SEMUA laporan per userId|date|type (bukan cuma satu) -
        // 1 tanggal bisa punya 2 baris shift (mis. Pagi & Malam) dengan jenis sesi
        // yang sama. Pencocokan ke baris yang benar dilakukan di _resolveOorReport().
        this.outOfRadiusList = {};
        this.outOfRadiusById = {};
        oorReports.forEach(r => {
            // Laporan yang DITOLAK: sesinya sudah dikosongkan, jangan ikut
            // menandai jam (mis. absen ulang) dengan badge Luar Radius.
            if (r.status === 'rejected') return;
            const key = `${r.userId}|${r.date}|${r.type}`;
            this.outOfRadiusMap[key] = r;
            // Tanggal & jam laporan dihitung ulang dari createdAt (UTC) ke WITA, sama
            // dengan zona waktu absensi. Kolom date/time laporan ditulis server pakai
            // zona waktu script (WIB), jadi jamnya 1 jam lebih awal dari jam absensi.
            const w = this._oorWita(r);
            const wkey = `${r.userId}|${w.date}|${r.type}`;
            (this.outOfRadiusList[wkey] = this.outOfRadiusList[wkey] || []).push(Object.assign({}, r, { _wMin: w.min }));
            this.outOfRadiusById[String(r.id)] = r;
        });

        // Lookup laporan luar-wilayah per userId+date+type - sama polanya
        // dengan outOfRadiusMap di atas, dipakai untuk badge "Luar Unit
        // Wilayah" di renderAttendanceReports().
        const oowReports = pick(oowResult, 'laporan luar wilayah');
        this.outOfWilayahMap = {};
        oowReports.forEach(r => {
            const key = `${r.userId}|${r.date}|${r.type}`;
            this.outOfWilayahMap[key] = r;
        });

        // Daftar lokasi kantor (Kantor Pusat, Unit SPAM, dsb) - dipakai
        // sessionGps() untuk mencocokkan titik GPS tiap sesi absen (Masuk/
        // Istirahat/Kembali/Pulang) ke NAMA lokasi terdekat (mis. "BNA
        // Amuntai", "SPAM Alabio"), bukan cuma pin GPS mentah. Sama seperti
        // fallback yang dipakai settings.js/face-recognition.js - kalau
        // "office_locations" belum diisi, coba field lama office_lat/lng
        // (1 lokasi saja).
        const settingsData = (settingsResult.status === 'fulfilled' && settingsResult.value && settingsResult.value.data) || {};
        this.officeLocations = [];
        if (settingsData.office_locations) {
            try {
                const parsed = JSON.parse(settingsData.office_locations);
                if (Array.isArray(parsed)) this.officeLocations = parsed;
            } catch (e) { /* JSON rusak, biarkan kosong */ }
        }
        if (this.officeLocations.length === 0 && settingsData.office_lat && settingsData.office_lng) {
            this.officeLocations = [{ nama: 'Kantor', lat: settingsData.office_lat, lng: settingsData.office_lng }];
        }

        // Konfigurasi jam per Jenis Jadwal (lihat session-status.js) - dipakai
        // renderAttendanceReports()/renderAttendanceMobileCards() buat hitung
        // status PER SESI ("Hadir Tepat Waktu"/"Hadir Terlambat"), gantinya
        // kolom "Status" per hari yang sudah dihapus.
        // PERBAIKAN PERFORMA: oper settingsResult yang SUDAH diambil di
        // Promise.allSettled di atas, supaya getShiftTypesConfigFull() tidak
        // fetch ulang 'Settings' dari server (sebelumnya jadi 2x request
        // getSettings() terpisah tiap kali halaman ini dibuka pertama kali).
        this.shiftTypesConfigFull = await getShiftTypesConfigFull(
            settingsResult.status === 'fulfilled' ? settingsResult.value : null
        );

        // Fallback ke localStorage hanya untuk bagian yang benar-benar kosong/gagal
        if (employees.length === 0) employees = storage.get('admin_employees', []);
        if (attendances.length === 0) attendances = storage.get('attendance', []);

        this.rawAttendance = attendances;
        this.rawEmployees = employees;
        this.rawIzin = izinList;

        this.attendanceData = employees.map(emp => {
            const empAtt = attendances.filter(a => String(a.userId) === String(emp.id));
            let present = 0;
            let late = 0;
            empAtt.forEach(a => {
                // Kecualikan hari Izin/Cuti (yang otomatis "diisi" di
                // Attendance begitu disetujui - lihat _markAttendanceRangeAsExcused
                // di Attendance.gs) dari hitungan present - itu SUDAH
                // dihitung terpisah lewat leaveDays di bawah, supaya tidak
                // dobel dihitung present DAN cuti/izin sekaligus.
                const statusLower = String(a.status || '').toLowerCase();
                if (a.clockIn && statusLower !== 'izin' && statusLower !== 'cuti') {
                    present++;
                    if (statusLower === 'terlambat') late++;
                }
            });
            const empLeaves = leaves.filter(l => String(l.userId) === String(emp.id) && l.status === 'approved');
            const empIzin = izinList.filter(i => String(i.userId) === String(emp.id) && i.status === 'approved');
            let leaveDays = 0;
            empLeaves.forEach(l => leaveDays += parseInt(l.duration) || 1);
            empIzin.forEach(i => leaveDays += parseInt(i.duration) || 1);
            return {
                name: emp.name,
                department: emp.department,
                present,
                late,
                absent: leaveDays,
                total: present + leaveDays
            };
        });

        const currentUser = auth.getCurrentUser();

        this.jurnalData = jurnals.map(j => {
            let emp = employees.find(e => e.id === j.userId);
            if (!emp && currentUser) emp = { name: currentUser.name, department: currentUser.department || '-' };
            if (!emp) emp = { name: 'Karyawan', department: '-' };
            return {
                date: j.date,
                name: emp.name,
                department: emp.department,
                tasks: j.tasks || '-',
                achievements: j.achievements || '-',
                obstacles: j.obstacles || '-',
                plan: j.plan || '-',
                photo: j.photo || null,
                status: j.tasks ? 'filled' : 'empty',
                updatedAt: j.updatedAt
            };
        });

        // Deduplikasi by id
        const uniqueLeaves = leaves.filter((l, i, arr) =>
            arr.findIndex(x => String(x.id) === String(l.id)) === i
        );
        const uniqueIzin = izinList.filter((i, idx, arr) =>
            arr.findIndex(x => String(x.id) === String(i.id)) === idx
        );

        this.rawLeaves = uniqueLeaves;

        // Kuota "Permohonan Izin Harian" - 2 HARI per tahun per karyawan
        // (Samakan dengan _hitungKuotaIzinHarian di Leave.gs/Izin.gs backend
        // & _checkIzinHarianQuota di izin.js frontend - user tetap boleh
        // mengajukan Izin Harian melebihi kuota ini, TIDAK diblokir, cuma
        // ditandai di sini untuk ditinjau admin). Dihitung dari status
        // 'approved' saja & dijumlah dari field `duration` (hari), sama
        // seperti pola kuota Cuti Tahunan di bawah.
        const KUOTA_IZIN_HARIAN = 2;
        const tahunIniIzinHarian = new Date().getFullYear();
        const izinHarianTotalByUser = {};
        uniqueIzin.forEach(i => {
            if (i.type !== 'izin_harian' || i.status !== 'approved') return;
            if (!(i.date || '').startsWith(String(tahunIniIzinHarian))) return;
            const uid = String(i.userId);
            izinHarianTotalByUser[uid] = (izinHarianTotalByUser[uid] || 0) + (parseInt(i.duration) || 0);
        });
        this.izinHarianQuota = { total: izinHarianTotalByUser, kuota: KUOTA_IZIN_HARIAN, tahun: tahunIniIzinHarian };

        this.leaveData = [
            ...uniqueLeaves.map(l => {
                let emp = employees.find(e => String(e.id) === String(l.userId));
                if (!emp && currentUser && String(currentUser.id) === String(l.userId))
                    emp = { name: currentUser.name, department: currentUser.department || '-' };
                if (!emp) emp = { name: l.userId || 'Karyawan', department: '-' };
                return {
                    id: l.id,
                    kind: 'leave',
                    userId: l.userId,
                    name: emp.name || emp.nama || l.userId,
                    department: emp.department || emp.unitKerja || '-',
                    bagian: emp.bagian || '-',
                    role: emp.role || 'staff',
                    position: emp.position || emp.jabatan || '-',
                    type: l.type === 'annual' ? 'Cuti Tahunan'
                        : l.type === 'important' ? 'Cuti Alasan Penting'
                        : l.type === 'sick' ? 'Cuti Sakit'
                        : l.type === 'besar' ? 'Cuti Besar'
                        : l.type === 'maternity' ? 'Cuti Melahirkan'
                        : l.type === 'other' ? 'Keterangan Lain-lain'
                        : (l.typeLabel || l.type || 'Cuti'),
                    rawType: l.type || '',
                    hasAttachment: l.hasAttachment === true || l.hasAttachment === 'true' || l.hasAttachment === 'TRUE',
                    fileUrl: l.fileUrl || '',
                    dates: l.startDate && l.endDate
                        ? (l.startDate === l.endDate
                            ? dateTime.formatDate(l.startDate, 'dmy')
                            : `${dateTime.formatDate(l.startDate, 'dmy')} - ${dateTime.formatDate(l.endDate, 'dmy')}`)
                        : (l.startDate ? dateTime.formatDate(l.startDate, 'dmy') : '-'),
                    duration: l.duration != null ? l.duration : '-',
                    reason: l.reason || l.alasan || '-',
                    status: l.status || 'pending',
                    startDate: l.startDate || '',
                    asmenId:          l.asmenId          || '',
                    asmenName:        l.asmenName        || '',
                    asmenNik:         l.asmenNik         || '',
                    asmenApprovedAt:  l.asmenApprovedAt  || '',
                    asmenNote:        l.asmenNote        || '',
                    managerName:      l.managerName      || '',
                    managerNik:       l.managerNik       || '',
                    managerApprovedAt: l.managerApprovedAt || '',
                    managerNote:      l.managerNote      || '',
                    hrManagerName:      l.hrManagerName      || '',
                    hrManagerNik:       l.hrManagerNik       || '',
                    hrManagerApprovedAt: l.hrManagerApprovedAt || '',
                    hrManagerNote:      l.hrManagerNote      || '',
                    directorName:      l.directorName      || '',
                    directorNik:       l.directorNik       || '',
                    directorApprovedAt: l.directorApprovedAt || '',
                    directorNote:      l.directorNote      || '',
                    rejectedBy:        l.rejectedBy        || '',
                    rejectedByRole:    l.rejectedByRole    || '',
                    rejectedNote:      l.rejectedNote      || '',
                    tundaSampai:       l.tundaSampai       || '',
                    cancelledNote:        l.cancelledNote        || '',
                    cancelledAt:          l.cancelledAt          || '',
                    cancelledBy:          l.cancelledBy          || ''
                };
            }),
            ...uniqueIzin.map(i => {
                let emp = employees.find(e => String(e.id) === String(i.userId));
                if (!emp && currentUser && String(currentUser.id) === String(i.userId))
                    emp = { name: currentUser.name, department: currentUser.department || '-' };
                if (!emp) emp = { name: i.userId || 'Karyawan', department: '-' };
                // Keterangan "sudah melewati kuota Izin Harian" - ditandai
                // di SETIAP baris Izin Harian milik karyawan yang total
                // pakainya tahun ini sudah > kuota, bukan cuma baris yang
                // bikin dia lewat kuota (supaya kelihatan konsisten di
                // rekap, bukan cuma di 1 baris acak).
                const overQuotaNote = (i.type === 'izin_harian' &&
                    (izinHarianTotalByUser[String(i.userId)] || 0) > KUOTA_IZIN_HARIAN)
                    ? `Sudah ${izinHarianTotalByUser[String(i.userId)]} hari (lebih dari kuota ${KUOTA_IZIN_HARIAN} hari/tahun)`
                    : '';
                return {
                    id: i.id,
                    kind: 'izin',
                    userId: i.userId,
                    name: emp.name || emp.nama || i.userId,
                    department: emp.department || emp.unitKerja || '-',
                    bagian: emp.bagian || '-',
                    role: emp.role || 'staff',
                    position: emp.position || emp.jabatan || '-',
                    rawType: i.type || '',
                    type: i.type === 'sick' ? 'Sakit'
                        : i.type === 'permission' ? 'Izin Penting'
                        : i.type === 'emergency' ? 'Keadaan Darurat'
                        : i.type === 'keluar_kantor' ? 'Izin Keluar Kantor'
                        : i.type === 'izin_harian' ? 'Izin Harian'
                        : (i.typeLabel || 'Izin'),
                    overQuotaNote: overQuotaNote,
                    dates: i.date ? dateTime.formatDate(i.date, 'dmy') : '-',
                    duration: i.type === 'keluar_kantor'
                        ? this.hitungDurasiJam(i.jamKeluar, i.jamMasuk)
                        : (i.duration != null ? i.duration : '-'),
                    jamKeluar: i.jamKeluar || '',
                    jamMasuk: i.jamMasuk || '',
                    hasAttachment: i.hasAttachment === true || i.hasAttachment === 'true' || i.hasAttachment === 'TRUE',
                    fileUrl: i.fileUrl || '',
                    reason: i.reason || i.alasan || '-',
                    status: i.status || 'pending',
                    startDate: i.date || '',
                    dateEnd: i.dateEnd || '',
                    asmenId:          i.asmenId          || '',
                    asmenName:        i.asmenName        || '',
                    asmenNik:         i.asmenNik         || '',
                    asmenApprovedAt:  i.asmenApprovedAt  || '',
                    asmenNote:        i.asmenNote        || '',
                    managerName:      i.managerName      || '',
                    managerNik:       i.managerNik       || '',
                    managerApprovedAt: i.managerApprovedAt || '',
                    managerNote:      i.managerNote      || '',
                    hrManagerName:      i.hrManagerName      || '',
                    hrManagerNik:       i.hrManagerNik       || '',
                    hrManagerApprovedAt: i.hrManagerApprovedAt || '',
                    hrManagerNote:      i.hrManagerNote      || '',
                    directorName:      i.directorName      || '',
                    directorNik:       i.directorNik       || '',
                    directorApprovedAt: i.directorApprovedAt || '',
                    directorNote:      i.directorNote      || '',
                    // [TAMBAHAN] Paraf approver (opsional) - dipakai cetak surat.
                    asmenParaf:        i.asmenParaf        || '',
                    asmenParafDate:    i.asmenParafDate    || '',
                    managerParaf:      i.managerParaf      || '',
                    managerParafDate:  i.managerParafDate  || '',
                    hrManagerParaf:    i.hrManagerParaf    || '',
                    hrManagerParafDate: i.hrManagerParafDate || '',
                    directorParaf:     i.directorParaf     || '',
                    directorParafDate: i.directorParafDate || '',
                    applicantParaf:    i.applicantParaf    || '',
                    applicantParafDate: i.applicantParafDate || '',
                    rejectedBy:        i.rejectedBy        || '',
                    rejectedByRole:    i.rejectedByRole    || '',
                    rejectedNote:      i.rejectedNote      || '',
                    cancelledNote:        i.cancelledNote        || '',
                    cancelledAt:          i.cancelledAt          || '',
                    cancelledBy:          i.cancelledBy          || ''
                };
            })
        ];

        // Hitung kuota cuti tahunan per karyawan (12 hari/tahun). Terpakai
        // dihitung dari status 'approved' (disetujui final Direktur) saja.
        // (Samakan dengan _hitungSisaCutiTahunan di Leave.gs backend)
        const KUOTA_CUTI = 12;
        const tahunIni = new Date().getFullYear();
        this.leaveQuota = {};

        // (Notifikasi pop-up "kuota cuti tahunan habis" untuk admin DIHAPUS atas
        // permintaan - kuota tetap dihitung di bawah untuk kolom/tampilan sisa cuti.)
        employees.forEach(emp => {
            const cutiTahunanTerpakai = uniqueLeaves.filter(l =>
                String(l.userId) === String(emp.id) &&
                l.status === 'approved' &&
                l.type === 'annual' &&
                (l.startDate || '').startsWith(String(tahunIni))
            );
            const totalPakai = cutiTahunanTerpakai.reduce((sum, l) => sum + (parseInt(l.duration) || 0), 0);
            const sisa = KUOTA_CUTI - totalPakai;
            this.leaveQuota[String(emp.id)] = { pakai: totalPakai, sisa: Math.max(0, sisa) };
        });

        // [DIHAPUS] Toast "Izin Harian ... melewati kuota" untuk admin - menumpuk di
        // layar kalau banyak karyawan. Info yang sama sekarang hanya tampil di
        // keterangan baris Izin Harian milik karyawan bersangkutan (overQuotaNote
        // di atas: "Sudah N hari (lebih dari kuota 2 hari/tahun)").
    },

    /**
     * Hitung durasi antara jamKeluar & jamMasuk (format "HH:MM") menjadi teks "X jam Y menit".
     * Khusus dipakai untuk Surat Izin Keluar Kantor.
     */
    hitungDurasiJam(jamKeluar, jamMasuk) {
        if (!jamKeluar || !jamMasuk) return '-';
        const [h1, m1] = jamKeluar.split(':').map(Number);
        const [h2, m2] = jamMasuk.split(':').map(Number);
        if ([h1, m1, h2, m2].some(n => isNaN(n))) return '-';
        let totalMenit = (h2 * 60 + m2) - (h1 * 60 + m1);
        if (totalMenit < 0) totalMenit += 24 * 60; // jaga-jaga kalau lintas tengah malam
        const jam = Math.floor(totalMenit / 60);
        const menit = totalMenit % 60;
        if (jam === 0) return `${menit} menit`;
        if (menit === 0) return `${jam} jam`;
        return `${jam} jam ${menit} menit`;
    },

    populateEmployeeFilter() {
        const employees = storage.get('admin_employees', []);
        const select = document.getElementById('jurnal-employee-filter');
        if (select) {
            select.innerHTML = '<option value="">Semua Karyawan</option>' +
                employees.map(emp => `<option value="${emp.name}">${emp.name}</option>`).join('');
        }
    },

    bindAttendanceEvents() {
        // PENTING: fungsi ini terpanggil lagi setiap kali halaman Rekap
        // Absensi dibuka (bukan cuma sekali), padahal tombol-tombolnya
        // adalah elemen statis yang sama (tidak dibuat ulang oleh router).
        // Tanpa guard ini, listener numpuk tiap kali halaman dibuka lagi,
        // jadi 1 klik bisa memicu export/print berkali-kali sekaligus -
        // sama persis seperti bug notifikasi kemarin.
        if (this._attendanceListenersAttached) return;
        this._attendanceListenersAttached = true;

        const exportBtn = document.getElementById('btn-export-attendance');
        if (exportBtn) exportBtn.addEventListener('click', () => this.exportToExcel('attendance'));

        // [TAMBAHAN] Tombol "Export Detail" - export per-hari per-sesi
        // (Tanggal, Shift, Masuk, Istirahat, Kembali, Pulang + Status),
        // sama seperti isi tabel Rekap Absensi di layar (tanpa Lokasi/Foto).
        const exportDetailBtn = document.getElementById('btn-export-attendance-detail');
        if (exportDetailBtn) exportDetailBtn.addEventListener('click', () => this._exportAttendanceDetailXlsx());

        const printBtn = document.getElementById('btn-print-attendance');
        if (printBtn) printBtn.addEventListener('click', () => this.printReport('attendance'));

        // [TAMBAHAN] Ctrl+P / Print browser di halaman Rekap Absensi: tampilan layar dimuat bertahap (12 karyawan),
        // jadi sebelum dialog cetak muncul SEMUA karyawan dirender dulu, lalu dikembalikan bertahap setelah selesai.
        if (!this._beforePrintBound) {
            this._beforePrintBound = true;
            window.addEventListener('beforeprint', () => {
                if (typeof router !== 'undefined' && router.currentPage !== 'attendance-reports') return;
                if (!document.getElementById('page-attendance-reports')) return;
                this._attCetakPenuh = true;
                this._attLimit = 1000000;
                try { this.renderAttendanceReports(); } catch (e) { /* abaikan */ }
            });
            window.addEventListener('afterprint', () => {
                if (!this._attCetakPenuh) return;
                this._attCetakPenuh = false;
                this._attLimit = 12;
                try { this.renderAttendanceReports(); } catch (e) { /* abaikan */ }
            });
        }

        const nameFilter = document.getElementById('attendance-name-filter');
        if (nameFilter) nameFilter.addEventListener('input', (e) => {
            this.filters.attendance.name = e.target.value.trim();
            // PERBAIKAN PERFORMA: tunda render sampai berhenti mengetik,
            // supaya tidak membangun ulang seluruh tabel di tiap ketukan.
            // [23 Nov 2026] jeda 300 -> 500 ms: di HP, render di sela-sela
            // mengetik terasa menahan keyboard.
            clearTimeout(this._attNameTimer);
            this._attNameTimer = setTimeout(() => this.renderAttendanceReports(), 500);
        });

        const monthFilter = document.getElementById('attendance-month-filter');
        if (monthFilter) {
            // Default ke bulan berjalan sudah dipasang di loadData() -
            // lihat _attendanceMonthDefaulted - di sini tinggal
            // mencerminkannya ke elemen <select>, supaya data yang tampil
            // pertama kali adalah rekap bulan ini (bukan seluruh histori
            // sekaligus).
            monthFilter.value = this.filters.attendance.month;

            monthFilter.addEventListener('change', (e) => {
                this.filters.attendance.month = e.target.value;
                // PERBAIKAN PERFORMA (24 September 2026): ganti filter
                // Bulan berarti rentang tanggal yang dibutuhkan berubah -
                // fetch ulang dari server (dibatasi rentang baru), bukan
                // cuma render ulang dari data lama.
                this._reloadAttendanceReports();
            });
        }

        const bagianFilter = document.getElementById('attendance-bagian-filter');
        if (bagianFilter) {
            // Isi opsi "Bagian" secara dinamis dari data karyawan yang ada,
            // sama seperti di Rekap Cuti & Izin.
            const existingValues = Array.from(bagianFilter.options).map(o => o.value);
            const uniqueBagian = [...new Set((this.rawEmployees || [])
                .map(e => e.bagian)
                .filter(b => b && b.trim()))].sort();
            uniqueBagian.forEach(b => {
                if (!existingValues.includes(b)) {
                    const opt = document.createElement('option');
                    opt.value = b;
                    opt.textContent = b;
                    bagianFilter.appendChild(opt);
                }
            });

            bagianFilter.addEventListener('change', (e) => {
                this.filters.attendance.bagian = e.target.value;
                this.renderAttendanceReports();
            });
        }

        const jadwalFilter = document.getElementById('attendance-jadwal-filter');
        if (jadwalFilter) {
            // Isi opsi "Jenis Jadwal" dari konfigurasi yang sama dipakai di
            // form Tambah/Edit Karyawan (lihat jenis-jadwal-util.js), supaya
            // daftarnya selalu sinkron tanpa hardcode di sini.
            getJenisJadwalOptions().then(keys => {
                const existingValues = Array.from(jadwalFilter.options).map(o => o.value);
                keys.forEach(k => {
                    if (!existingValues.includes(k)) {
                        const opt = document.createElement('option');
                        opt.value = k;
                        opt.textContent = JENIS_JADWAL_LABELS[k] || k;
                        jadwalFilter.appendChild(opt);
                    }
                });
            }).catch(e => console.error('Gagal memuat daftar Jenis Jadwal untuk filter:', e));

            jadwalFilter.addEventListener('change', (e) => {
                this.filters.attendance.jadwal = e.target.value;
                this.renderAttendanceReports();
            });
        }

        // [TAMBAHAN] Filter "Unit Wilayah" - sama persis pola-nya dengan
        // filter "Bagian" di atas (opsi diisi dinamis dari data karyawan,
        // bukan hardcode).
        const unitFilter = document.getElementById('attendance-unit-filter');
        if (unitFilter) {
            const existingValues = Array.from(unitFilter.options).map(o => o.value);
            const uniqueUnits = [...new Set((this.rawEmployees || [])
                .map(e => e.unitWilayah)
                .filter(u => u && u.trim()))].sort();
            uniqueUnits.forEach(u => {
                if (!existingValues.includes(u)) {
                    const opt = document.createElement('option');
                    opt.value = u;
                    opt.textContent = u;
                    unitFilter.appendChild(opt);
                }
            });

            unitFilter.addEventListener('change', (e) => {
                this.filters.attendance.unitWilayah = e.target.value;
                this.renderAttendanceReports();
            });
        }

        // Filter "Dari Tanggal" / "Sampai Tanggal" - dipakai BERBARENGAN
        // (AND) dengan filter Bulan yang sudah ada, bukan menggantikannya.
        // Kosong berarti tidak dibatasi ke arah itu (mis. cuma isi "Dari
        // Tanggal" saja berarti "sejak tanggal itu s.d. seterusnya").
        const dateFromFilter = document.getElementById('attendance-date-from-filter');
        if (dateFromFilter) dateFromFilter.addEventListener('change', (e) => {
            this.filters.attendance.dateFrom = e.target.value;
            // PERBAIKAN PERFORMA (24 September 2026): lihat komentar di
            // listener monthFilter di atas - rentang tanggal berubah,
            // fetch ulang dari server.
            this._reloadAttendanceReports();
        });

        const dateToFilter = document.getElementById('attendance-date-to-filter');
        if (dateToFilter) dateToFilter.addEventListener('change', (e) => {
            this.filters.attendance.dateTo = e.target.value;
            this._reloadAttendanceReports();
        });
    },

    // PERBAIKAN PERFORMA (24 September 2026): dipanggil listener filter
    // Bulan/Dari-Sampai Tanggal di atas - fetch ulang attendance dari
    // server sesuai rentang filter TERBARU (lewat _fetchAttendanceForFilters(),
    // sama seperti loadData()), lalu render ulang. Filter Nama/Bagian/
    // Jenis Jadwal TIDAK lewat sini (tetap renderAttendanceReports()
    // langsung) karena tidak mengubah rentang tanggal yang perlu diambil
    // dari server - cukup disaring ulang dari data yang sudah ada.
    async _reloadAttendanceReports() {
        try {
            const attResult = await this._fetchAttendanceForFilters();
            this.rawAttendance = (attResult && attResult.success !== false && attResult.data) || [];
        } catch (e) {
            console.error('Gagal memuat ulang data Rekap Absensi:', e);
            toast.error('Gagal memuat ulang data Rekap Absensi');
        }
        this.renderAttendanceReports();
        this._muatJadwalWajib();
    },

    bindJurnalEvents() {
        // Sama seperti bindAttendanceEvents() - cegah listener numpuk.
        if (this._jurnalListenersAttached) return;
        this._jurnalListenersAttached = true;

        const exportBtn = document.getElementById('btn-export-jurnal');
        const printBtn = document.getElementById('btn-print-jurnal');
        if (exportBtn) exportBtn.addEventListener('click', () => this.exportToExcel('jurnal'));
        if (printBtn) printBtn.addEventListener('click', () => this.printReport('jurnal'));

        const monthFilter = document.getElementById('jurnal-month');
        if (monthFilter) monthFilter.addEventListener('change', (e) => {
            this.filters.jurnal.month = e.target.value;
            this.renderJurnalReports();
        });

        const empFilter = document.getElementById('jurnal-employee-filter');
        if (empFilter) empFilter.addEventListener('change', (e) => {
            this.filters.jurnal.employee = e.target.value;
            this.renderJurnalReports();
        });

        const statusFilter = document.getElementById('jurnal-status-filter');
        if (statusFilter) statusFilter.addEventListener('change', (e) => {
            this.filters.jurnal.status = e.target.value;
            this.renderJurnalReports();
        });
    },

    bindLeaveEvents() {
        // Sama seperti bindAttendanceEvents() - cegah listener numpuk.
        if (this._leaveListenersAttached) return;
        this._leaveListenersAttached = true;

        const exportBtn = document.getElementById('btn-export-leave');
        const printBtn = document.getElementById('btn-print-leave');
        if (exportBtn) exportBtn.addEventListener('click', () => this.exportToExcel('leave'));
        if (printBtn) printBtn.addEventListener('click', () => this.printReport('leave'));

        const monthFilter = document.getElementById('leave-month');
        if (monthFilter) {
            // Default ke BULAN BERJALAN (dinamis), sebelumnya hardcode
            // "2026-03" (Maret) di HTML jadi ketinggalan terus tiap bulan.
            const now = new Date();
            const currentYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            monthFilter.value = currentYearMonth;
            this.filters.leave.month = currentYearMonth;

            monthFilter.addEventListener('change', (e) => {
                this.filters.leave.month = e.target.value;
                this.renderLeaveReports();
            });
        }

        // PENAMBAHAN: filter Nama Karyawan untuk Rekap Cuti & Izin (pola sama
        // dengan filter nama di Rekap Absensi). Berlaku juga untuk Export
        // Excel & Cetak karena keduanya memakai data yang sudah difilter.
        const nameFilter = document.getElementById('leave-name-filter');
        if (nameFilter) nameFilter.addEventListener('input', (e) => {
            this.filters.leave.name = e.target.value.trim();
            this.renderLeaveReports();
        });

        const typeFilter = document.getElementById('leave-type-filter');
        if (typeFilter) typeFilter.addEventListener('change', (e) => {
            this.filters.leave.type = e.target.value;
            this.renderLeaveReports();
        });

        const statusFilter = document.getElementById('leave-status-filter');
        if (statusFilter) statusFilter.addEventListener('change', (e) => {
            this.filters.leave.status = e.target.value;
            this.renderLeaveReports();
        });

        const bagianFilter = document.getElementById('leave-bagian-filter');
        if (bagianFilter) {
            // Isi opsi "Bagian" secara dinamis dari data karyawan yang ada,
            // supaya selalu sinkron kalau daftar bagian berubah - tanpa
            // hardcode daftar bagian di sini.
            const existingValues = Array.from(bagianFilter.options).map(o => o.value);
            const uniqueBagian = [...new Set((this.rawEmployees || [])
                .map(e => e.bagian)
                .filter(b => b && b.trim()))].sort();
            uniqueBagian.forEach(b => {
                if (!existingValues.includes(b)) {
                    const opt = document.createElement('option');
                    opt.value = b;
                    opt.textContent = b;
                    bagianFilter.appendChild(opt);
                }
            });

            bagianFilter.addEventListener('change', (e) => {
                this.filters.leave.bagian = e.target.value;
                this.renderLeaveReports();
            });
        }
    },

    getFilteredAttendance() {
        const { month, name, bagian, jadwal, unitWilayah, dateFrom, dateTo } = this.filters.attendance;
        return this.rawAttendance.filter(row => {
            const emp = this.rawEmployees.find(e => String(e.id) === String(row.userId));
            if (!emp) return false;
            const matchesBagian = !bagian || emp.bagian === bagian;
            const matchesJadwal = !jadwal || emp.shift === jadwal;
            const matchesUnit = !unitWilayah || emp.unitWilayah === unitWilayah;
            const matchesName = !name || String(emp.name || '').toLowerCase().includes(name.toLowerCase());
            const matchesMonth = !month || (row.date && row.date.startsWith(month));
            // Filter "Dari Tanggal"/"Sampai Tanggal" - format tanggal di
            // data ("YYYY-MM-DD") bisa dibandingkan langsung sebagai teks
            // karena urutannya sama dengan urutan kronologisnya.
            const matchesDateFrom = !dateFrom || (row.date && row.date >= dateFrom);
            const matchesDateTo = !dateTo || (row.date && row.date <= dateTo);
            return matchesBagian && matchesJadwal && matchesUnit && matchesName && matchesMonth && matchesDateFrom && matchesDateTo;
        }).map(row => {
            const emp = this.rawEmployees.find(e => String(e.id) === String(row.userId));
            return { ...row, empName: emp?.name || '-', empDept: emp?.department || '-' };
        });
    },

    getFilteredJurnal() {
        return this.jurnalData.filter(row => {
            const matchesEmp = !this.filters.jurnal.employee || row.name === this.filters.jurnal.employee;
            const matchesStatus = !this.filters.jurnal.status || row.status === this.filters.jurnal.status;
            return matchesEmp && matchesStatus;
        });
    },

    getFilteredLeave() {
        const { month, name, type, status, bagian } = this.filters.leave;
        return this.leaveData.filter(row => {
            const matchesName = !name || String(row.name || '').toLowerCase().includes(name.toLowerCase());
            const matchesMonth = !month || (row.startDate && row.startDate.startsWith(month));
            const matchesType = !type ||
                (type === 'cuti' && row.type.toLowerCase().includes('cuti')) ||
                (type === 'izin' && row.kind === 'izin') ||
                (type === 'sakit' && row.type.toLowerCase().includes('sakit'));
            const matchesStatus = !status || row.status === status;
            const matchesBagian = !bagian || row.bagian === bagian;
            return matchesName && matchesMonth && matchesType && matchesStatus && matchesBagian;
        }).sort((a, b) => {
            // Terbaru di atas: tanggal mulai terbaru dulu, lalu ID terbesar (pengajuan terakhir) dulu.
            const d = String(b.startDate || '').localeCompare(String(a.startDate || ''));
            if (d) return d;
            const ia = Number(a.id), ib = Number(b.id);
            if (Number.isFinite(ia) && Number.isFinite(ib) && ia !== ib) return ib - ia;
            return String(b.id).localeCompare(String(a.id));
        });
    },

    /**
     * Baris pending izin/sakit (belum final disetujui) untuk 1 karyawan di
     * bulan yang sedang difilter - dipakai renderAttendanceReports() supaya
     * Rekap Absensi Admin menampilkan hal yang sama seperti Riwayat Absensi
     * karyawan sendiri (lihat _buildSyntheticPendingIzinRows di absensi.js -
     * logikanya sengaja disamakan persis). Data izin semua karyawan sudah
     * dimuat sekali di this.rawIzin (lihat init/loadAllData di atas).
     */
    _buildPendingIzinRowsForEmployee(empId, month) {
        const izinList = (this.rawIzin || []).filter(i => String(i.userId) === String(empId));
        if (!izinList.length) return [];

        const PENDING_STATUSES = ['pending', 'asmen_approved', 'manajer_bidang_approved', 'manajer_approved'];
        const existingDates = new Set((this.rawAttendance || [])
            .filter(r => String(r.userId) === String(empId))
            .map(r => r.date));

        let monthStart = '0000-01-01', monthEnd = '9999-12-31';
        if (month) {
            const [yearStr, monthStr] = month.split('-');
            monthStart = `${yearStr}-${monthStr}-01`;
            const lastDay = new Date(parseInt(yearStr, 10), parseInt(monthStr, 10), 0).getDate();
            monthEnd = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
        }

        const rows = [];
        izinList.forEach(rec => {
            if (rec.type === 'keluar_kantor' || rec.type === 'sick') return;
            if (PENDING_STATUSES.indexOf(rec.status) === -1) return;

            const start = rec.date;
            let end = rec.dateEnd;
            if (!end && start) {
                const durasi = parseInt(rec.duration, 10) || 1;
                const d = new Date(start);
                d.setDate(d.getDate() + durasi - 1);
                end = d.toISOString().split('T')[0];
            }
            if (!start || !end) return;
            if (end < monthStart || start > monthEnd) return;

            for (let d = new Date(Math.max(new Date(start), new Date(monthStart))); d <= new Date(Math.min(new Date(end), new Date(monthEnd))); d.setDate(d.getDate() + 1)) {
                const dateStr = d.toISOString().split('T')[0];
                if (existingDates.has(dateStr)) continue;
                rows.push({ date: dateStr, _syntheticPendingIzin: true, _pendingIzinLabel: rec.typeLabel || 'Izin' });
            }
        });
        return rows;
    },

    /**
     * Helper bersama untuk filter Bulan + Dari Tanggal + Sampai Tanggal di
     * halaman Rekap Absensi - dipakai di 3 tempat (tabel desktop, lookup
     * alamat GPS, kartu mobile) supaya hasilnya selalu konsisten satu sama
     * lain, tidak ada yang kelewat diperbarui saat filter tanggal ditambah.
     */
    _applyAttendanceDateFilters(rows, month, dateFrom, dateTo) {
        let filtered = rows;
        if (month) filtered = filtered.filter(r => r.date && r.date.startsWith(month));
        if (dateFrom) filtered = filtered.filter(r => r.date && r.date >= dateFrom);
        if (dateTo) filtered = filtered.filter(r => r.date && r.date <= dateTo);
        return filtered;
    },

    // [TAMBAHAN 21 Desember 2026] Rekap berbasis jadwal: ambil tanggal WAJIB absen tiap karyawan dari server
    // (Rekapjadwal.gs) untuk rentang filter yang aktif. Hari wajib tanpa baris absensi = "Tidak Hadir"
    // (murni perbandingan jadwal, tidak ada yang ditulis ke data). Berjalan di latar belakang: tabel tampil dulu,
    // lalu digambar ulang begitu jadwalnya tiba. Gagal / belum tiba -> tampilan seperti biasa.
    async _muatJadwalWajib() {
        const { from, to } = this._attendanceFetchRange();
        if (!from || !to) { this._jadwalWajib = null; this._jadwalWajibKey = ''; return; }
        const key = from + '|' + to;
        if (this._jadwalWajibKey === key && this._jadwalWajib) return;
        try {
            const r = await api.getJadwalWajibRekap(from, to);
            await this._muatTanggalMerah(from, to);
            if (r && r.success !== false && r.data && r.data.byUser) {
                this._jadwalWajib = r.data.byUser;
                this._jadwalSesi = r.data.sesi || {};
                this._masukLibur = r.data.masukLibur || {};
                this._jadwalHariIni = r.data.today || '';
                this._jadwalWajibKey = key;
                // Hanya gambar ulang bila filter belum berganti selama menunggu.
                const now = this._attendanceFetchRange();
                if (now.from + '|' + now.to === key) this.renderAttendanceReports();
            }
        } catch (e) { console.error('Gagal memuat jadwal wajib absen:', e); }
    },

    // Tanggal merah nasional untuk tahun-tahun pada rentang filter (dipakai badge Hadir & Total).
    async _muatTanggalMerah(from, to) {
        try {
            const peta = {};
            const y1 = parseInt(String(from).substring(0, 4), 10), y2 = parseInt(String(to).substring(0, 4), 10);
            for (let y = y1; y <= y2 && y - y1 < 3; y++) {
                const res = await api.getHolidayDates(y);
                if (res && res.success && res.data) Object.assign(peta, res.data);
            }
            this._tanggalMerah = peta;
        } catch (e) { this._tanggalMerah = {}; }
    },

    // Jumlah tanggal merah pada rentang filter yang belum punya baris absensi - sama dengan baris "Tanggal Merah"
    // di Riwayat Absensi karyawan (tidak berlaku untuk Jenis Jadwal berjadwal jaga/rosterCheck).
    _buildTanggalMerahRowsForEmployee(emp, existingRows, month, dateFrom, dateTo) {
        const range = this._attendanceFetchRange();
        if (!range.from || !range.to || !this._tanggalMerah) return [];
        const cfg = this.shiftTypesConfigFull && this.shiftTypesConfigFull[emp.shift];
        if (!cfg || cfg.rosterCheck) return [];
        const ada = new Set((existingRows || []).map(r => r.date));
        // [PERBAIKAN 2026-12-24] Non-Reguler yang terjadwal jaga di tanggal merah: hari kerja biasa.
        const masuk = new Set((this._jadwalWajibKey === range.from + '|' + range.to && this._masukLibur && this._masukLibur[String(emp.id)]) || []);
        return Object.keys(this._tanggalMerah).filter(d => {
            if (d < range.from || d > range.to || ada.has(d) || masuk.has(d)) return false;
            if (month && !d.startsWith(month)) return false;
            if (dateFrom && d < dateFrom) return false;
            if (dateTo && d > dateTo) return false;
            return true;
        }).map(d => ({ date: d, shift: emp.shift || '', _syntheticLibur: true, _liburIsHoliday: true, _liburLabel: 'Tanggal Merah: ' + this._tanggalMerah[d] }));
    },
    _hitungTanggalMerah(emp, existingRows, month, dateFrom, dateTo) {
        return this._buildTanggalMerahRowsForEmployee(emp, existingRows, month, dateFrom, dateTo).length;
    },

    // Baris SEMU "Tidak Hadir" untuk tanggal wajib absen (menurut jadwal) yang tidak punya baris apa pun
    // (absensi asli, Izin/Cuti/Dinas Luar, maupun baris izin pending). existingRows = baris yang sudah ada.
    _buildTidakHadirRowsForEmployee(emp, existingRows, month, dateFrom, dateTo) {
        const range = this._attendanceFetchRange();
        if (!this._jadwalWajib || this._jadwalWajibKey !== range.from + '|' + range.to) return [];
        const wajib = this._jadwalWajib[String(emp.id)];
        if (!wajib || !wajib.length) return [];
        const ada = new Set((existingRows || []).map(r => r.date));
        return wajib.filter(d => {
            if (ada.has(d)) return false;
            if (month && !d.startsWith(month)) return false;
            if (dateFrom && d < dateFrom) return false;
            if (dateTo && d > dateTo) return false;
            return true;
        }).map(d => ({ date: d, shift: emp.shift || '', _syntheticTidakHadir: true, _belumAbsen: d === this._jadwalHariIni }));
    },

    // Keterangan jadwal jaga di bawah tanggal (khusus karyawan berjadwal jaga: Operator/SATPAM/SPAM/TRD):
    // "Jadwal: Pagi" bila tanggal itu terjadwal, "Di luar jadwal jaga" bila ia absen di tanggal yang tidak terjadwal.
    _jadwalChipHtml(emp, date) {
        const sesiEmp = this._jadwalSesi && this._jadwalSesi[String(emp.id)];
        if (!sesiEmp || !date) return '';
        const nama = k => String(k).replace(/(^|[\s_-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
        if (sesiEmp[date]) {
            const label = sesiEmp[date].split(',').map(nama).join(' + ');
            return `<br><small style="color:#4338CA;font-weight:600;font-size:0.68rem;"><i class="fas fa-calendar-check"></i> Jadwal: ${label}</small>`;
        }
        const bln = date.substring(0, 7);
        if (Object.keys(sesiEmp).some(d => d.startsWith(bln))) {
            return '<br><small style="color:#B45309;font-weight:600;font-size:0.68rem;"><i class="fas fa-triangle-exclamation"></i> Di luar jadwal jaga</small>';
        }
        return '';
    },

    // PERBAIKAN PERFORMA: kelompokkan rawAttendance per userId SEKALI (bukan
    // menyaring seluruh array untuk tiap karyawan = O(karyawan x absensi)).
    _attendanceIndex() {
        const src = this.rawAttendance || [];
        if (this._attIdxSrc === src && this._attIdxLen === src.length && this._attIdx) return this._attIdx;
        const m = new Map();
        src.forEach(r => {
            const k = String(r.userId);
            let a = m.get(k);
            if (!a) { a = []; m.set(k, a); }
            a.push(r);
        });
        this._attIdx = m; this._attIdxSrc = src; this._attIdxLen = src.length;
        return m;
    },

    // Badge "Tidak Hadir" per sesi untuk hari terjadwal tanpa absen. TRD & Operator 24 Jam hanya Masuk & Pulang.
    // [TAMBAHAN 22 Des 2026] Sesi yang literal "Tidak Hadir" pada hari yang SUDAH ada absennya (mis. Masuk ada, Pulang tidak)
    // ditampilkan & dihitung "Terlewat". "Tidak Hadir" hanya untuk hari tanpa absen sama sekali.
    _adaAbsenHari(row) {
        return !!row && ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].some(f => row[f] && row[f] !== 'Tidak Hadir');
    },
    _teksSesi(row, v) {
        if (v === 'Tidak Hadir' && this._adaAbsenHari(row)) {
            return '<span style="color:#B45309;font-weight:600;"><i class="fas fa-hourglass-end"></i> Terlewat</span>';
        }
        return v || '–';
    },

    _sesiTidakHadir(emp) {
        const duaSesi = /^(trd\b|operator\s*-?\s*24\s*jam)/i.test(String((emp && emp.shift) || '').trim());
        const badge = '<span style="display:inline-block;white-space:nowrap;background:#FEE2E2;color:#B91C1C;padding:4px 10px;border-radius:20px;font-weight:600;font-size:0.72rem;"><i class="fas fa-user-xmark"></i> Tidak Hadir</span>';
        return ['Masuk', 'Istirahat', 'Kembali', 'Pulang'].map((label, i) => ({ label, isi: (duaSesi && (i === 1 || i === 2)) ? '–' : badge }));
    },

    renderAttendanceReports() {
        const attIdx = this._attendanceIndex();
        const container = document.getElementById('attendance-reports-body');
        if (!container) return;

        const { month, name, bagian, jadwal, unitWilayah, dateFrom, dateTo } = this.filters.attendance;
        const months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'];

        let employees = [...(this.rawEmployees || [])];
        if (bagian) employees = employees.filter(e => e.bagian === bagian);
        if (jadwal) employees = employees.filter(e => e.shift === jadwal);
        if (unitWilayah) employees = employees.filter(e => e.unitWilayah === unitWilayah);
        if (name) employees = employees.filter(e => String(e.name || '').toLowerCase().includes(name.toLowerCase()));
        employees.sort((a, b) => {
            const deptCompare = String(a.department || '').localeCompare(String(b.department || ''));
            if (deptCompare !== 0) return deptCompare;
            return String(a.name || '').localeCompare(String(b.name || ''));
        });

        if (employees.length === 0) {
            container.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:2rem;">Tidak ada data karyawan</td></tr>';
            // [23 Nov 2026] pastikan tombol "Tampilkan lebih banyak" di kartu mobile ikut hilang.
            const _mc = document.getElementById('attendance-mobile-cards');
            if (_mc) _mc.innerHTML = '';
            return;
        }

        // [PERBAIKAN PERFORMA 23 Nov 2026] Gambar karyawan BERTAHAP. Dulu SEMUA karyawan yang cocok dibangun sekaligus
        // (ribuan baris HTML) di tiap render - berat, terutama saat mengetik di kolom Nama. Sekarang 12 karyawan
        // pertama dulu; sisanya muncul saat digulir ke bawah (atau lewat tombol). Cetak & Export Excel TIDAK terpengaruh
        // karena memakai data langsung, bukan isi tabel di layar. Jumlah yang tampil kembali ke 12 setiap filter berubah.
        const ATT_BATCH = 12;
        const attSig = [month, name, bagian, jadwal, unitWilayah, dateFrom, dateTo].join('|');
        if (this._attLimitSig !== attSig || !this._attLimit) { this._attLimitSig = attSig; this._attLimit = ATT_BATCH; }
        const totalCocok = employees.length;
        if (totalCocok > this._attLimit) employees = employees.slice(0, this._attLimit);
        const sisaKaryawan = totalCocok - employees.length;

        let html = '';
        employees.forEach(emp => {
            let rows = [...(attIdx.get(String(emp.id)) || [])];
            if (typeof PotonganAbsensi !== 'undefined') rows = PotonganAbsensi.tandaiTerlewat(PotonganAbsensi.tandaiPulangTRD(rows), this.shiftTypesConfigFull);
            rows = this._applyAttendanceDateFilters(rows, month, dateFrom, dateTo);

            const initials = (emp.name || 'K').split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase();
            const colors = ['#F59E0B','#3B82F6','#10B981','#EF4444','#8B5CF6'];
            const color = colors[(emp.name || '').charCodeAt(0) % colors.length];
            // "Terlambat" tetap dihitung sebagai hadir (cuma telat absen masuk),
            // bukan status tandingan dari "Hadir" - makanya totalHadir mencakup
            // keduanya, dan totalTerlambat cuma breakdown info tambahan.
            // 'izin'/'cuti' juga dihitung Hadir - sama seperti Dinas Luar
            // (statusnya sudah 'hadir' langsung dari backend) - Izin/Cuti
            // yang disetujui penuh bukan ketidakhadiran. DIHITUNG DARI rows
            // ASLI (sebelum baris pending izin semu digabung di bawah) -
            // pending izin BUKAN kehadiran, jangan sampai menggelembungkan
            // Total hari (sama seperti renderHistoryStats di absensi.js).
            // (26 September 2026) + jumlah kejadian Istirahat/Kembali berlabel
            // "Terlambat" - lihat countBreakSessionsVeryLate() di session-status.js.
            // [PERBAIKAN 2026-12-21] hitung dari LABEL sesi yang tampil di tabel (bukan r.status yang beku) - lihat hitungTerlambatSesi() di session-status.js
            const totalTerlambat = (typeof hitungTerlambatSesi === 'function' ? hitungTerlambatSesi(this.shiftTypesConfigFull, rows, false) : null) ?? (rows.filter(r => ['terlambat','late'].includes(String(r.status||'').toLowerCase())).length
                + (typeof countBreakSessionsVeryLate === 'function' ? countBreakSessionsVeryLate(this.shiftTypesConfigFull, rows) : 0));
            let totalHadir = rows.filter(r => ['hadir','ontime','terlambat','late','izin','cuti'].includes(String(r.status||'').toLowerCase())).length;
            let totalHari = rows.length;

            // "Hadir Terlambat" - beda dari "Terlambat" di atas (yang cuma
            // merefleksikan status keseluruhan hari, pada praktiknya cuma
            // mencerminkan sesi Masuk). Di sini dihitung per KEJADIAN
            // (bukan per hari) - tiap sesi (Masuk/Istirahat/Kembali/Pulang)
            // yang kena label PERSIS "Hadir Terlambat" lewat
            // getSessionAttendanceLabel() (fungsi yang SAMA dipakai
            // mewarnai tiap sel di tabel, lihat baris ~862) dihitung +1
            // sendiri-sendiri. PENTING: sesi Masuk yang SANGAT telat
            // (veryLate) teksnya "Terlambat" (bukan "Hadir Terlambat") -
            // lihat session-status.js - jadi harus dicek lbl.text-nya
            // PERSIS, bukan cuma flag lbl.late/lbl.veryLate (keduanya sama-
            // sama true untuk kasus veryLate, padahal labelnya beda).
            let totalHadirTerlambat = 0;
            const hadirTerlambatPerBulan = {}; // [TAMBAHAN] batas 5/bulan, 1 sesi = 0,5
            if (this.shiftTypesConfigFull) {
                rows.forEach(r => {
                    const statusLower = String(r.status || '').toLowerCase();
                    if (!isAttendanceRowCountable(statusLower)) return;
                    ['clockIn','breakStart','breakEnd','clockOut'].forEach(field => {
                        if (!r[field]) return;
                        const lbl = getSessionAttendanceLabel(this.shiftTypesConfigFull, r.shift, r.date, field, r[field]);
                        if (lbl && lbl.text === 'Hadir Terlambat') {
                            totalHadirTerlambat++;
                            const blnKey = String(r.date || '').substring(0, 7);
                            hadirTerlambatPerBulan[blnKey] = (hadirTerlambatPerBulan[blnKey] || 0) + 1;
                        }
                    });
                });
            }

            // [TAMBAHAN] "Tidak Hadir" - sesi yang otomatis ditandai literal
            // teks ini oleh backend saat masih kosong lewat batas waktu
            // (lihat Attendance.gs) - dihitung per KEJADIAN sesi, sama pola
            // dengan totalHadirTerlambat di atas. Sesi yang ditandai
            // "Hadir (Kendala Teknis)" (sanggahan disetujui - lihat
            // Sanggahanabsensi.gs) atau "SPK" (Surat Perintah Kerja
            // disetujui - lihat Spk.gs) dihitung sebagai Hadir juga,
            // ditambahkan ke totalHadir yang sudah dihitung di atas.
            let totalTidakHadir = 0;
            let totalTerlewat = 0; // sesi tidak diabsen pada hari yang sudah ada absennya
            rows.forEach(r => {
                const adaAbsenHari = this._adaAbsenHari(r);
                // Badge Hadir dihitung per HARI (sama dengan Riwayat Absensi karyawan, absensi.js): hari yang punya
                // sesi "Hadir (Kendala Teknis)"/"SPK" cuma +1 dan hanya kalau harinya belum terhitung lewat status.
                const sudahTerhitungHadir = ['hadir', 'ontime', 'terlambat', 'late', 'izin', 'cuti'].includes(String(r.status || '').toLowerCase());
                let adaSesiHadirKhusus = false;
                ['clockIn','breakStart','breakEnd','clockOut'].forEach(field => {
                    const val = r[field];
                    if (val === 'Tidak Hadir') { if (adaAbsenHari) totalTerlewat++; else totalTidakHadir++; }
                    else if (val === 'Hadir (Kendala Teknis)' || val === 'SPK') adaSesiHadirKhusus = true;
                });
                if (adaSesiHadirKhusus && !sudahTerhitungHadir) totalHadir++;
            });

            // Baris pending izin semu digabung SETELAH statistik di atas
            // dihitung, supaya cuma memengaruhi tampilan tabel per-hari, bukan
            // badge Hadir/Terlambat/Total.
            const pendingIzinRows = this._buildPendingIzinRowsForEmployee(emp.id, month);
            rows = [...rows, ...pendingIzinRows];
            // [TAMBAHAN 21 Desember 2026] Hari wajib absen menurut jadwal yang tidak ada absennya = Tidak Hadir.
            const tidakHadirRows = this._buildTidakHadirRowsForEmployee(emp, rows, month, dateFrom, dateTo);
            totalTidakHadir += tidakHadirRows.filter(r => !r._belumAbsen).length;
            totalHari += tidakHadirRows.filter(r => !r._belumAbsen).length;
            { const merah = this._hitungTanggalMerah(emp, rows, month, dateFrom, dateTo); totalHari += merah; } // [DIUBAH 22 Des 2026] tanggal merah tidak dihitung ke badge Hadir (tetap masuk Total)
            rows = [...rows, ...tidakHadirRows, ...this._buildTanggalMerahRowsForEmployee(emp, rows, month, dateFrom, dateTo)];
            rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));

            html += `
                <tr class="employee-group-header" style="background:var(--bg-secondary,#f8f9fa);">
                    <td colspan="9" style="padding:12px 16px;">
                        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
                            <div style="display:flex;align-items:center;gap:10px;">
                                <div style="width:38px;height:38px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:0.85rem;flex-shrink:0;">${initials}</div>
                                <div>
                                    <div style="font-weight:600;font-size:0.95rem;">${emp.name || '-'}</div>
                                    <div style="font-size:0.78rem;color:var(--text-muted);">${emp.department || '-'} — ${emp.bagian || '-'} — ${emp.position || '-'} — ${emp.shift || '-'}</div>
                                    <div style="margin-top:3px;">${Object.values(hadirTerlambatPerBulan).some(n => n * 0.5 > 5) ? '<span title="Batas Hadir Terlambat: 5 kali per bulan (1 sesi = 0,5)" style="display:inline-flex;align-items:center;gap:4px;background:#FEE2E2;color:#B91C1C;padding:2px 8px;border-radius:20px;font-weight:600;font-size:0.68rem;"><i class="fas fa-exclamation-circle"></i>Hadir Terlambat sudah melebihi batas per bulan</span>' : ''}</div>
                                </div>
                            </div>
                            <div style="display:flex;gap:12px;font-size:0.8rem;flex-wrap:wrap;">
                                <span style="background:#d1fae5;color:#065f46;padding:3px 10px;border-radius:20px;font-weight:500;">Hadir: ${totalHadir}</span>
                                <span style="background:#fef3c7;color:#92400e;padding:3px 10px;border-radius:20px;font-weight:500;">Terlambat: ${totalTerlambat}</span>
                                <span style="background:#FFE4D6;color:#C2410C;padding:3px 10px;border-radius:20px;font-weight:500;">Hadir Terlambat: ${totalHadirTerlambat}</span>
                                <span style="background:#FEE2E2;color:#B91C1C;padding:3px 10px;border-radius:20px;font-weight:500;">Tidak Hadir: ${totalTidakHadir}</span>
${totalTerlewat ? `<span style="background:#F1F5F9;color:#475569;padding:3px 10px;border-radius:20px;font-weight:500;" title="Sesi yang terlewat (tidak diabsen) pada hari yang sudah ada absennya">Terlewat: ${totalTerlewat}</span>` : ''}
                                <span style="background:#e0e7ff;color:#3730a3;padding:3px 10px;border-radius:20px;font-weight:500;">Total: ${totalHari} hari</span>
                                ${this._kuotaBadgesHtml(emp.id)}
                                ${this._potonganBadgeHtml(emp, month, dateFrom, dateTo, totalTerlambat, totalTidakHadir + totalTerlewat, rows)}
                            </div>
                        </div>
                    </td>
                </tr>
                <tr style="background:#f1f5f9;font-size:0.78rem;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;">
                    <td style="padding:8px 12px;">Tanggal</td>
                    <td style="padding:8px 12px;">Shift</td>
                    <td style="padding:8px 12px;">Masuk</td>
                    <td style="padding:8px 12px;">Istirahat</td>
                    <td style="padding:8px 12px;">Kembali</td>
                    <td style="padding:8px 12px;">Pulang</td>
                    <td style="padding:8px 12px;">Lokasi</td>
                    <td style="padding:8px 12px;">Foto</td>
                </tr>
            `;

            if (rows.length === 0) {
                html += `<tr><td colspan="8" style="text-align:center;padding:1.5rem;color:var(--text-muted);font-size:0.85rem;"><i class="fas fa-calendar-times" style="margin-right:6px;"></i>Tidak ada data absensi pada periode ini</td></tr>`;
            } else {
                rows.forEach(row => {
                    const [y, m, d] = (row.date || '').split('-');
                    const dateStr = (y && m && d) ? `${d} ${months[parseInt(m)-1]} ${y}` : '-';

                    // Baris SEMU Izin/Sakit yang MASIH PENDING (lihat
                    // _buildPendingIzinRowsForEmployee di atas) - merah,
                    // sama pola dengan Riwayat Absensi karyawan sendiri.
                    if (row._syntheticLibur) {
                        html += `
                            <tr style="border-bottom:1px solid var(--border-color,#e5e7eb);">
                                <td style="padding:10px 12px;font-size:0.85rem;">${dateStr}</td>
                                <td style="padding:10px 12px;font-size:0.82rem;">${emp.shift || '-'}</td>
                                <td colspan="4" style="padding:10px 12px;text-align:center;">
                                    <span style="background:#FEE2E2;color:#B91C1C;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;"><i class="fas fa-flag"></i> ${row._liburLabel}</span>
                                </td>
                                <td style="padding:10px 12px;">–</td>
                                <td style="padding:10px 12px;">–</td>
                            </tr>
                        `;
                        return;
                    }

                    if (row._syntheticTidakHadir && !row._belumAbsen) {
                        html += `
                            <tr style="border-bottom:1px solid var(--border-color,#e5e7eb);">
                                <td style="padding:10px 12px;font-size:0.85rem;">${dateStr}${this._jadwalChipHtml(emp, row.date)}<br><small style="color:#B91C1C;font-weight:600;font-size:0.68rem;">Terjadwal, tidak ada absen</small></td>
                                <td style="padding:10px 12px;font-size:0.82rem;">${emp.shift || '-'}</td>
                                ${this._sesiTidakHadir(emp).map(x => `<td style="padding:10px 12px;">${x.isi}</td>`).join('')}
                                <td style="padding:10px 12px;">–</td>
                                <td style="padding:10px 12px;">–</td>
                            </tr>
                        `;
                        return;
                    }

                    if (row._syntheticTidakHadir) {
                        html += `
                            <tr style="border-bottom:1px solid var(--border-color,#e5e7eb);">
                                <td style="padding:10px 12px;font-size:0.85rem;">${dateStr}${this._jadwalChipHtml(emp, row.date)}</td>
                                <td style="padding:10px 12px;font-size:0.82rem;">${emp.shift || '-'}</td>
                                <td colspan="4" style="padding:10px 12px;text-align:center;">
                                    <span style="background:${row._belumAbsen ? '#FEF3C7' : '#FEE2E2'};color:${row._belumAbsen ? '#92400E' : '#B91C1C'};padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                        <i class="fas ${row._belumAbsen ? 'fa-clock' : 'fa-user-xmark'}"></i> ${row._belumAbsen ? 'Belum absen' : 'Tidak Hadir'}
                                    </span>
                                    <br><small style="color:${row._belumAbsen ? '#92400E' : '#B91C1C'};font-weight:600;font-size:0.7rem;">${row._belumAbsen ? 'Terjadwal hari ini' : 'Terjadwal, tidak ada absen'}</small>
                                </td>
                                <td style="padding:10px 12px;">–</td>
                                <td style="padding:10px 12px;">–</td>
                            </tr>
                        `;
                        return;
                    }

                    if (row._syntheticPendingIzin) {
                        html += `
                            <tr style="border-bottom:1px solid var(--border-color,#e5e7eb);">
                                <td style="padding:10px 12px;font-size:0.85rem;">${dateStr}</td>
                                <td style="padding:10px 12px;font-size:0.82rem;">${emp.shift || '-'}</td>
                                <td colspan="4" style="padding:10px 12px;text-align:center;">
                                    <span style="background:#FEE2E2;color:#B91C1C;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                        <i class="fas fa-hourglass-half"></i> ${row._pendingIzinLabel} - Menunggu Persetujuan
                                    </span>
                                    <br><small style="color:#B91C1C;font-weight:600;font-size:0.7rem;">Menunggu ditinjau</small>
                                </td>
                                <td style="padding:10px 12px;">–</td>
                                <td style="padding:10px 12px;">–</td>
                            </tr>
                        `;
                        return;
                    }

                    // Baris Izin/Cuti - PENTING soal Sakit: sejak diajukan
                    // (belum tentu disetujui) sudah punya baris Attendance,
                    // jadi status 'izin' BELUM TENTU berarti sudah
                    // disetujui - cek status record Izin aslinya
                    // (this.rawIzin) untuk tentukan merah/hijau. Cuti selalu
                    // hijau (baris Cuti baru dibuat setelah disetujui
                    // penuh). Sama pola dengan Riwayat Absensi karyawan
                    // sendiri.
                    const statusLowerRow = String(row.status || '').toLowerCase();
                    if (statusLowerRow === 'izin' || statusLowerRow === 'cuti') {
                        let isPendingRow = false;
                        if (row.excusedRefType === 'izin' && row.excusedRefId) {
                            const linkedIzin = (this.rawIzin || []).find(i => String(i.id) === String(row.excusedRefId));
                            if (linkedIzin && linkedIzin.status && linkedIzin.status !== 'approved' && linkedIzin.status !== 'rejected') {
                                isPendingRow = true;
                            }
                        }

                        if (isPendingRow) {
                            html += `
                                <tr style="border-bottom:1px solid var(--border-color,#e5e7eb);">
                                    <td style="padding:10px 12px;font-size:0.85rem;">${dateStr}</td>
                                    <td style="padding:10px 12px;font-size:0.82rem;">${row.shift || '-'}</td>
                                    <td colspan="4" style="padding:10px 12px;text-align:center;">
                                        <span style="background:#FEE2E2;color:#B91C1C;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                            <i class="fas fa-hourglass-half"></i> ${row.clockIn || 'Izin'} - Menunggu Persetujuan
                                        </span>
                                        <br><small style="color:#B91C1C;font-weight:600;font-size:0.7rem;">Menunggu ditinjau</small>
                                    </td>
                                    <td style="padding:10px 12px;">–</td>
                                    <td style="padding:10px 12px;">–</td>
                                </tr>
                            `;
                            return;
                        }

                        html += `
                            <tr style="border-bottom:1px solid var(--border-color,#e5e7eb);">
                                <td style="padding:10px 12px;font-size:0.85rem;">${dateStr}</td>
                                <td style="padding:10px 12px;font-size:0.82rem;">${row.shift || '-'}</td>
                                <td colspan="4" style="padding:10px 12px;text-align:center;">
                                    <span style="background:#D1FAE5;color:#065F46;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                        <i class="fas fa-check-circle"></i> ${row.clockIn || (statusLowerRow === 'cuti' ? 'Cuti' : 'Izin')}
                                    </span>
                                    <br><small style="color:#065F46;font-weight:600;font-size:0.7rem;">Sudah ditinjau</small>
                                </td>
                                <td style="padding:10px 12px;">–</td>
                                <td style="padding:10px 12px;">–</td>
                            </tr>
                        `;
                        return;
                    }

                    const coords = this._parseLatLng(row.verificationLocation);
                    const coordLabel = coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : '';
                    const lokasiHtml = coords
                        ? `<span id="loc-t-${row.id}" style="font-size:0.75rem;"><i class="fas fa-spinner fa-spin" style="color:var(--text-muted);font-size:0.7rem;"></i><small style="color:var(--text-muted);">${coordLabel}</small></span>`
                        : '<span style="color:var(--text-muted)">–</span>';
                    const fotoHtml = row.verificationPhoto
                        ? `<img src="${row.verificationPhoto}" loading="lazy" decoding="async" style="width:32px;height:32px;border-radius:50%;object-fit:cover;cursor:pointer;" onclick="adminReports.viewPhoto('${row.verificationPhoto}')">`
                        : '<span style="color:var(--text-muted)">–</span>';

                    // Tandai absen yang skor kecocokan wajahnya "kurang yakin"
                    // (lihat FACE_MATCH_CONFIDENT_ZONE di face-recognition.js) -
                    // absen tetap diloloskan sistem, tapi ditandai di sini
                    // supaya admin bisa tinjau ulang manual lewat foto-nya.
                    const faceFlagRaw = String(row.faceMatchFlag).toLowerCase();
                    const faceReviewBadge = (faceFlagRaw === 'true')
                        ? `<br><span onclick="adminReports.showFaceMatchInfo('${row.faceMatchScore || ''}')" style="display:inline-block;margin-top:4px;background:#FEF3C7;color:#D97706;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;"><i class="fas fa-user-shield"></i> Perlu Review <i class="fas fa-circle-info" style="font-size:0.6rem;"></i></span>`
                        : '';

                    // Status PER SESI ("Hadir Tepat Waktu"/"Hadir Terlambat") -
                    // gantinya kolom "Status" per hari yang sudah dihapus.
                    // null (mis. utk "Cuti Tahunan"/Dinas Luar) berarti tidak
                    // ditampilkan apa-apa, jamnya tetap tampil apa adanya.
                    const sessionStatusHtml = (field, actualValue) => {
                        const lbl = getSessionAttendanceLabel(this.shiftTypesConfigFull, row.shift, row.date, field, actualValue);
                        if (!lbl) return '';
                        // PERBAIKAN: "Terlambat" (lewat batas toleransi) dikasih
                        // merah, beda dari "Hadir Terlambat" (masih dalam
                        // toleransi, kuning) - lihat session-status.js.
                        const color = lbl.veryLate ? '#DC2626' : (lbl.late ? '#D97706' : '#059669');
                        return `<br><small style="color:${color};font-weight:600;font-size:0.68rem;">${lbl.text}</small>`;
                    };

                    // GPS per sesi (Masuk/Istirahat/Kembali/Pulang) - ikon kecil
                    // yang bisa diklik, muncul di sebelah jam kalau ada titik
                    // koordinat tersimpan untuk sesi itu spesifik (bukan cuma
                    // GPS umum yang cuma nunjuk sesi terakhir).
                    const sessionGps = (locField) => {
                        const c = this._parseLatLng(row[locField]);
                        if (!c) return '';
                        const namaLokasi = this._nearestOfficeName(c.lat, c.lng);
                        const namaHtml = namaLokasi
                            ? `<br><small style="color:var(--text-muted);font-size:0.68rem;">${this._esc(namaLokasi)}</small>`
                            : '';
                        return ` <i class="fas fa-map-marker-alt" style="color:#10b981;cursor:pointer;font-size:0.75rem;" onclick="adminReports.openMaps(${c.lat}, ${c.lng})" title="Lihat titik GPS sesi ini"></i>${namaHtml}`;
                    };

                    // Tandai jam yang tercatat di luar radius.
                    // Dulu catatannya cuma muncul lewat hover (title attribute) -
                    // di HP/touchscreen hover tidak berfungsi, jadi sekarang
                    // badge-nya bisa DIKLIK/DITAP untuk menampilkan catatannya.
                    const oorBadge = (type) => {
                        const r = this._resolveOorReport(emp.id, row, type);
                        if (!r) return '';
                        return `<br><span onclick="adminReports.showOutOfRadiusNote('${emp.id}', '${row.date}', '${type}', '${r.id}')" style="display:inline-block;margin-top:2px;background:#FEF3C7;color:#D97706;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;"><i class="fas fa-map-marker-alt"></i> Luar Radius${r.status === 'approved' ? ' ✓' : ''} <i class="fas fa-circle-info" style="font-size:0.6rem;"></i></span>`;
                    };

                    // Tandai jam yang tercatat di luar Unit Wilayah yang
                    // ditugaskan - sama pola/perilakunya dengan oorBadge di atas.
                    const oowBadge = (type) => {
                        const r = (this.outOfWilayahMap || {})[`${emp.id}|${row.date}|${type}`];
                        if (!r) return '';
                        return `<br><span onclick="adminReports.showOutOfWilayahNote('${emp.id}', '${row.date}', '${type}')" style="display:inline-block;margin-top:2px;background:#FDE68A;color:#92400E;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;"><i class="fas fa-map-signs"></i> Luar Unit Wilayah <i class="fas fa-circle-info" style="font-size:0.6rem;"></i></span>`;
                    };

                    // Kalau hari ini Dinas Luar (self-declare Surat Tugas/SPPD),
                    // tampilkan badge yang bisa diklik untuk buka dokumen
                    // suratnya (kalau ada link-nya) - lihat Surattugas.gs.
                    const dinasLuarBadge = row.isDinasLuar
                        ? (row.suratTugasFileUrl
                            ? `<br><span onclick="window.open('${row.suratTugasFileUrl}', '_blank')" style="display:inline-block;margin-top:4px;background:#DBEAFE;color:#1D4ED8;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;" title="${this._esc(row.suratTugasTujuan || '')}"><i class="fas fa-file-lines"></i> Surat Tugas</span>`
                            : `<br><span style="display:inline-block;margin-top:4px;background:#DBEAFE;color:#1D4ED8;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;" title="${this._esc(row.suratTugasTujuan || '')}"><i class="fas fa-file-lines"></i> Dinas Luar</span>`)
                        : '';

                    html += `
                        <tr style="border-bottom:1px solid var(--border-color,#e5e7eb);">
                            <td style="padding:10px 12px;font-size:0.85rem;">${dateStr}${dinasLuarBadge}${this._jadwalChipHtml(emp, row.date)}</td>
                            <td style="padding:10px 12px;font-size:0.82rem;">${row.shift || '-'}</td>
                            <td style="padding:10px 12px;font-weight:600;color:#10b981;">${this._teksSesi(row, row.clockIn)}${sessionStatusHtml('clockIn', row.clockIn)}${sessionGps('clockInLocation')}${oorBadge('clockIn')}${oowBadge('clockIn')}${this._reAbsenBadge(row, 'clockIn')}</td>
                            <td style="padding:10px 12px;color:var(--text-muted);">${this._teksSesi(row, row.breakStart)}${sessionStatusHtml('breakStart', row.breakStart)}${sessionGps('breakStartLocation')}${oorBadge('breakStart')}${oowBadge('breakStart')}${this._reAbsenBadge(row, 'breakStart')}</td>
                            <td style="padding:10px 12px;color:var(--text-muted);">${this._teksSesi(row, row.breakEnd)}${sessionStatusHtml('breakEnd', row.breakEnd)}${sessionGps('breakEndLocation')}${oorBadge('breakEnd')}${oowBadge('breakEnd')}${this._reAbsenBadge(row, 'breakEnd')}</td>
                            <td style="padding:10px 12px;font-weight:600;color:#EF4444;">${this._teksSesi(row, row.clockOut)}${sessionStatusHtml('clockOut', row.clockOut)}${sessionGps('clockOutLocation')}${oorBadge('clockOut')}${oowBadge('clockOut')}${this._reAbsenBadge(row, 'clockOut')}</td>
                            <td style="padding:10px 12px;font-size:0.75rem;max-width:160px;">${lokasiHtml}</td>
                            <td style="padding:10px 12px;">${fotoHtml}${faceReviewBadge}</td>
                        </tr>
                    `;
                });
            }
            html += `<tr><td colspan="8" style="padding:8px;background:transparent;border:none;"></td></tr>`;
        });

        const _tombolLagi = (id) => `<button type="button" id="${id}" onclick="adminReports.tampilkanLebihBanyakAbsensi()" style="padding:10px 18px;border:1px solid var(--border-color,#e5e7eb);border-radius:10px;background:#fff;color:var(--text-primary,#111);font-weight:600;cursor:pointer;"><i class="fas fa-chevron-down" style="margin-right:6px;"></i>Tampilkan ${Math.min(ATT_BATCH, sisaKaryawan)} karyawan lagi (sisa ${sisaKaryawan})</button>`;
        if (sisaKaryawan > 0) {
            html += `<tr id="att-more-row"><td colspan="8" style="padding:14px;text-align:center;background:transparent;border:none;">${_tombolLagi('att-more-btn')}</td></tr>`;
        }
        container.innerHTML = html;
        this.renderAttendanceMobileCards(employees, month, months, dateFrom, dateTo);
        if (sisaKaryawan > 0 && this._attMobileShown) {
            const mc = document.getElementById('attendance-mobile-cards');
            if (mc) mc.insertAdjacentHTML('beforeend', `<div style="text-align:center;padding:14px 0;">${_tombolLagi('att-more-btn-m')}</div>`);
        }
        this._pantauTombolLebihBanyak(sisaKaryawan > 0);

        // PERBAIKAN PERFORMA: alamat (reverse geocoding) diambil bertahap
        // (maks 3 sekaligus), hanya untuk baris yang masih ada di layar, dan
        // dibatalkan kalau tabel sudah dirender ulang (token).
        const tok = (this._geoToken = (this._geoToken || 0) + 1);
        const jobs = [];
        employees.forEach(emp => {
            let rows = [...(attIdx.get(String(emp.id)) || [])];
            if (typeof PotonganAbsensi !== 'undefined') rows = PotonganAbsensi.tandaiPulangTRD(rows);
            rows = this._applyAttendanceDateFilters(rows, month, dateFrom, dateTo);
            rows.forEach(row => {
                const coords = this._parseLatLng(row.verificationLocation);
                if (coords) jobs.push({ row, coords });
            });
        });
        let next = 0;
        const worker = async () => {
            while (next < jobs.length && tok === this._geoToken) {
                const { row, coords } = jobs[next++];
                const elTable = document.getElementById(`loc-t-${row.id}`);
                const elCard = document.getElementById(`loc-m-${row.id}`);
                if (!elTable && !elCard) continue;
                const address = await this._getAddressFromCoords(coords.lat, coords.lng);
                if (tok !== this._geoToken) return;
                const html = address
                    ? `<span style="font-size:0.75rem;">${address}</span><br><small style="color:var(--text-muted);font-size:0.7rem;">${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}</small>`
                    : `<small style="color:var(--text-muted);">${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}</small>`;
                if (elTable) elTable.innerHTML = html;
                if (elCard) elCard.innerHTML = html;
            }
        };
        for (let i = 0; i < 3; i++) worker();
    },

    // [23 Nov 2026] Muat 12 karyawan berikutnya di Rekap Absensi (dipanggil tombol atau saat digulir ke bawah).
    tampilkanLebihBanyakAbsensi() {
        if (this._attLoadingMore) return;
        this._attLoadingMore = true;
        this._attLimit = (this._attLimit || 12) + 12;
        setTimeout(() => {
            try { this.renderAttendanceReports(); } finally { this._attLoadingMore = false; }
        }, 0);
    },

    // Muat otomatis saat tombol "Tampilkan lebih banyak" mendekati layar (tombolnya tetap ada sebagai cadangan).
    _pantauTombolLebihBanyak(ada) {
        if (this._attMoreObserver) { this._attMoreObserver.disconnect(); this._attMoreObserver = null; }
        if (!ada || typeof IntersectionObserver === 'undefined') return;
        const obs = new IntersectionObserver((entries) => {
            if (entries.some(e => e.isIntersecting)) this.tampilkanLebihBanyakAbsensi();
        }, { rootMargin: '300px' });
        ['att-more-btn', 'att-more-btn-m'].forEach(id => {
            const el = document.getElementById(id);
            if (el) obs.observe(el);
        });
        this._attMoreObserver = obs;
    },

    // [TAMBAHAN 2026-11-10] Catatan untuk sesi yang diabsen ulang setelah sanggahan absensinya DITOLAK
    // (data: kolom reAbsenInfo per sesi, diisi reAbsenSanggahanAbsensi() di Sanggahanabsensi.gs).
    _reAbsenBadge(row, field) {
        let info = row && row.reAbsenInfo;
        if (!info) return '';
        if (typeof info === 'string') { try { info = JSON.parse(info); } catch (e) { return ''; } }
        const re = info && info[field];
        if (!re) return '';
        let tgl = '';
        if (re.date && String(re.date) !== String(row.date)) {
            const p = String(re.date).split('-');
            if (p.length === 3) tgl = ` (tgl ${p[2]}/${p[1]}/${p[0]})`;
        }
        return `<br><span style="display:inline-block;margin-top:2px;background:#FEE2E2;color:#B91C1C;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;" title="Sanggahan absensi sesi ini ditolak Admin, karyawan lalu absen ulang"><i class="fas fa-rotate-right"></i> Sanggahan ditolak &middot; Absen ulang${tgl}</span>`;
    },

    renderAttendanceMobileCards(employees, month, months, dateFrom, dateTo) {
        const container = document.getElementById('attendance-mobile-cards');
        if (!container) return;
        const attIdx = this._attendanceIndex();
        // PERBAIKAN PERFORMA: kartu mobile disembunyikan (display:none) di
        // layar lebar - tidak perlu dibangun sama sekali di sana. Kalau
        // ukuran layar berubah, dirender ulang (lihat _bindAttResize).
        this._attMobileShown = !!(window.matchMedia && window.matchMedia('(max-width: 576px)').matches);
        if (!this._attMobileShown) { container.innerHTML = ''; this._bindAttResize(); return; }
        this._bindAttResize();

        if (employees.length === 0) {
            container.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data karyawan</div>';
            return;
        }

        let html = '';
        employees.forEach(emp => {
            let rows = [...(attIdx.get(String(emp.id)) || [])];
            if (typeof PotonganAbsensi !== 'undefined') rows = PotonganAbsensi.tandaiTerlewat(PotonganAbsensi.tandaiPulangTRD(rows), this.shiftTypesConfigFull);
            rows = this._applyAttendanceDateFilters(rows, month, dateFrom, dateTo);

            const initials = (emp.name || 'K').split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase();
            const colors = ['#F59E0B','#3B82F6','#10B981','#EF4444','#8B5CF6'];
            const color = colors[(emp.name || '').charCodeAt(0) % colors.length];
            // "Terlambat" tetap dihitung sebagai hadir (cuma telat absen masuk),
            // bukan status tandingan dari "Hadir" - makanya totalHadir mencakup
            // keduanya, dan totalTerlambat cuma breakdown info tambahan.
            // 'izin'/'cuti' juga dihitung Hadir - sama seperti Dinas Luar
            // (statusnya sudah 'hadir' langsung dari backend) - Izin/Cuti
            // yang disetujui penuh bukan ketidakhadiran. DIHITUNG DARI rows
            // ASLI (sebelum baris pending izin semu digabung di bawah).
            // (26 September 2026) + jumlah kejadian Istirahat/Kembali berlabel
            // "Terlambat" - lihat countBreakSessionsVeryLate() di session-status.js.
            // [PERBAIKAN 2026-12-21] hitung dari LABEL sesi yang tampil di tabel (bukan r.status yang beku) - lihat hitungTerlambatSesi() di session-status.js
            const totalTerlambat = (typeof hitungTerlambatSesi === 'function' ? hitungTerlambatSesi(this.shiftTypesConfigFull, rows, false) : null) ?? (rows.filter(r => ['terlambat','late'].includes(String(r.status||'').toLowerCase())).length
                + (typeof countBreakSessionsVeryLate === 'function' ? countBreakSessionsVeryLate(this.shiftTypesConfigFull, rows) : 0));
            let totalHadir = rows.filter(r => ['hadir','ontime','terlambat','late','izin','cuti'].includes(String(r.status||'').toLowerCase())).length;
            let totalHari = rows.length;

            // "Hadir Terlambat" per-KEJADIAN - lihat komentar lengkap di
            // versi desktop (renderAttendanceReports) di atas, logikanya sama persis.
            let totalHadirTerlambat = 0;
            const hadirTerlambatPerBulan = {}; // [TAMBAHAN] batas 5/bulan, 1 sesi = 0,5
            if (this.shiftTypesConfigFull) {
                rows.forEach(r => {
                    const statusLower = String(r.status || '').toLowerCase();
                    if (!isAttendanceRowCountable(statusLower)) return;
                    ['clockIn','breakStart','breakEnd','clockOut'].forEach(field => {
                        if (!r[field]) return;
                        const lbl = getSessionAttendanceLabel(this.shiftTypesConfigFull, r.shift, r.date, field, r[field]);
                        if (lbl && lbl.text === 'Hadir Terlambat') {
                            totalHadirTerlambat++;
                            const blnKey = String(r.date || '').substring(0, 7);
                            hadirTerlambatPerBulan[blnKey] = (hadirTerlambatPerBulan[blnKey] || 0) + 1;
                        }
                    });
                });
            }

            // [TAMBAHAN] "Tidak Hadir" + tambahan Hadir dari "Hadir (Kendala
            // Teknis)"/"SPK" - lihat komentar lengkap di versi desktop
            // (renderAttendanceReports) di atas, logikanya sama persis.
            let totalTidakHadir = 0;
            let totalTerlewat = 0; // sesi tidak diabsen pada hari yang sudah ada absennya
            rows.forEach(r => {
                const adaAbsenHari = this._adaAbsenHari(r);
                // Badge Hadir dihitung per HARI (sama dengan Riwayat Absensi karyawan, absensi.js): hari yang punya
                // sesi "Hadir (Kendala Teknis)"/"SPK" cuma +1 dan hanya kalau harinya belum terhitung lewat status.
                const sudahTerhitungHadir = ['hadir', 'ontime', 'terlambat', 'late', 'izin', 'cuti'].includes(String(r.status || '').toLowerCase());
                let adaSesiHadirKhusus = false;
                ['clockIn','breakStart','breakEnd','clockOut'].forEach(field => {
                    const val = r[field];
                    if (val === 'Tidak Hadir') { if (adaAbsenHari) totalTerlewat++; else totalTidakHadir++; }
                    else if (val === 'Hadir (Kendala Teknis)' || val === 'SPK') adaSesiHadirKhusus = true;
                });
                if (adaSesiHadirKhusus && !sudahTerhitungHadir) totalHadir++;
            });

            const pendingIzinRowsM = this._buildPendingIzinRowsForEmployee(emp.id, month);
            rows = [...rows, ...pendingIzinRowsM];
            const tidakHadirRowsM = this._buildTidakHadirRowsForEmployee(emp, rows, month, dateFrom, dateTo);
            totalTidakHadir += tidakHadirRowsM.filter(r => !r._belumAbsen).length;
            totalHari += tidakHadirRowsM.filter(r => !r._belumAbsen).length;
            { const merah = this._hitungTanggalMerah(emp, rows, month, dateFrom, dateTo); totalHari += merah; } // [DIUBAH 22 Des 2026] tanggal merah tidak dihitung ke badge Hadir (tetap masuk Total)
            rows = [...rows, ...tidakHadirRowsM, ...this._buildTanggalMerahRowsForEmployee(emp, rows, month, dateFrom, dateTo)];
            rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));

            html += `
                <div class="mobile-card" style="margin-bottom:16px;">
                    <div class="mobile-card-header" style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
                        <div style="width:38px;height:38px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:0.85rem;flex-shrink:0;">${initials}</div>
                        <div style="flex:1;min-width:0;">
                            <div style="font-weight:600;font-size:0.95rem;">${emp.name || '-'}</div>
                            <div style="font-size:0.75rem;color:var(--text-muted);">${emp.department || '-'} — ${emp.bagian || '-'} — ${emp.position || '-'}</div>
                            <div style="margin-top:3px;">${Object.values(hadirTerlambatPerBulan).some(n => n * 0.5 > 5) ? '<span title="Batas Hadir Terlambat: 5 kali per bulan (1 sesi = 0,5)" style="display:inline-flex;align-items:center;gap:4px;background:#FEE2E2;color:#B91C1C;padding:2px 8px;border-radius:20px;font-weight:600;font-size:0.68rem;"><i class="fas fa-exclamation-circle"></i>Hadir Terlambat sudah melebihi batas per bulan</span>' : ''}</div>
                        </div>
                    </div>
                    <div style="display:flex;gap:8px;font-size:0.75rem;margin-bottom:10px;flex-wrap:wrap;">
                        <span style="background:#d1fae5;color:#065f46;padding:3px 10px;border-radius:20px;font-weight:500;">Hadir: ${totalHadir}</span>
                        <span style="background:#fef3c7;color:#92400e;padding:3px 10px;border-radius:20px;font-weight:500;">Terlambat: ${totalTerlambat}</span>
                        <span style="background:#FFE4D6;color:#C2410C;padding:3px 10px;border-radius:20px;font-weight:500;">Hadir Terlambat: ${totalHadirTerlambat}</span>
                        <span style="background:#FEE2E2;color:#B91C1C;padding:3px 10px;border-radius:20px;font-weight:500;">Tidak Hadir: ${totalTidakHadir}</span>
${totalTerlewat ? `<span style="background:#F1F5F9;color:#475569;padding:3px 10px;border-radius:20px;font-weight:500;" title="Sesi yang terlewat (tidak diabsen) pada hari yang sudah ada absennya">Terlewat: ${totalTerlewat}</span>` : ''}
                        <span style="background:#e0e7ff;color:#3730a3;padding:3px 10px;border-radius:20px;font-weight:500;">Total: ${totalHari} hari</span>
                        ${this._kuotaBadgesHtml(emp.id)}
                        ${this._potonganBadgeHtml(emp, month, dateFrom, dateTo, totalTerlambat, totalTidakHadir + totalTerlewat, rows)}
                    </div>
            `;

            if (rows.length === 0) {
                html += `<div style="text-align:center;padding:1rem;color:var(--text-muted);font-size:0.85rem;border-top:1px solid var(--border-color,#e5e7eb);"><i class="fas fa-calendar-times" style="margin-right:6px;"></i>Tidak ada data absensi pada periode ini</div>`;
            } else {
                rows.forEach(row => {
                    const [y, m, d] = (row.date || '').split('-');
                    const dateStr = (y && m && d) ? `${d} ${months[parseInt(m)-1]} ${y}` : '-';

                    // Baris SEMU Izin/Sakit yang MASIH PENDING - sama pola
                    // dengan tabel desktop di atas.
                    if (row._syntheticLibur) {
                        html += `
                            <div style="padding:10px 0;border-top:1px solid var(--border-color,#e5e7eb);text-align:center;">
                                <div style="font-weight:600;font-size:0.85rem;margin-bottom:6px;">${dateStr}</div>
                                <span style="background:#FEE2E2;color:#B91C1C;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;"><i class="fas fa-flag"></i> ${row._liburLabel}</span>
                            </div>
                        `;
                        return;
                    }

                    if (row._syntheticTidakHadir && !row._belumAbsen) {
                        html += `
                            <div style="padding:10px 0;border-top:1px solid var(--border-color,#e5e7eb);text-align:center;">
                                <div style="font-weight:600;font-size:0.85rem;margin-bottom:8px;">${dateStr}${this._jadwalChipHtml(emp, row.date)}<br><small style="color:#B91C1C;font-weight:600;font-size:0.68rem;">Terjadwal, tidak ada absen</small></div>
                                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                                    ${this._sesiTidakHadir(emp).map(x => `<div><small style="display:block;color:var(--text-muted);margin-bottom:3px;">${x.label}</small>${x.isi}</div>`).join('')}
                                </div>
                            </div>
                        `;
                        return;
                    }

                    if (row._syntheticTidakHadir) {
                        html += `
                            <div style="padding:10px 0;border-top:1px solid var(--border-color,#e5e7eb);text-align:center;">
                                <div style="font-weight:600;font-size:0.85rem;margin-bottom:6px;">${dateStr}${this._jadwalChipHtml(emp, row.date)}</div>
                                <span style="background:${row._belumAbsen ? '#FEF3C7' : '#FEE2E2'};color:${row._belumAbsen ? '#92400E' : '#B91C1C'};padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                    <i class="fas ${row._belumAbsen ? 'fa-clock' : 'fa-user-xmark'}"></i> ${row._belumAbsen ? 'Belum absen' : 'Tidak Hadir'}
                                </span>
                                <br><small style="color:${row._belumAbsen ? '#92400E' : '#B91C1C'};font-weight:600;font-size:0.7rem;">${row._belumAbsen ? 'Terjadwal hari ini' : 'Terjadwal, tidak ada absen'}</small>
                            </div>
                        `;
                        return;
                    }

                    if (row._syntheticPendingIzin) {
                        html += `
                            <div style="padding:10px 0;border-top:1px solid var(--border-color,#e5e7eb);text-align:center;">
                                <div style="font-weight:600;font-size:0.85rem;margin-bottom:6px;">${dateStr}</div>
                                <span style="background:#FEE2E2;color:#B91C1C;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                    <i class="fas fa-hourglass-half"></i> ${row._pendingIzinLabel} - Menunggu Persetujuan
                                </span>
                                <br><small style="color:#B91C1C;font-weight:600;font-size:0.7rem;">Menunggu ditinjau</small>
                            </div>
                        `;
                        return;
                    }

                    // Baris Izin/Cuti - cek status record Izin asli untuk
                    // Sakit (bisa masih pending, lihat komentar versi
                    // desktop di atas). Cuti selalu hijau.
                    const statusLowerRowM = String(row.status || '').toLowerCase();
                    if (statusLowerRowM === 'izin' || statusLowerRowM === 'cuti') {
                        let isPendingRowM = false;
                        if (row.excusedRefType === 'izin' && row.excusedRefId) {
                            const linkedIzinM = (this.rawIzin || []).find(i => String(i.id) === String(row.excusedRefId));
                            if (linkedIzinM && linkedIzinM.status && linkedIzinM.status !== 'approved' && linkedIzinM.status !== 'rejected') {
                                isPendingRowM = true;
                            }
                        }

                        if (isPendingRowM) {
                            html += `
                                <div style="padding:10px 0;border-top:1px solid var(--border-color,#e5e7eb);text-align:center;">
                                    <div style="font-weight:600;font-size:0.85rem;margin-bottom:6px;">${dateStr}</div>
                                    <span style="background:#FEE2E2;color:#B91C1C;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                        <i class="fas fa-hourglass-half"></i> ${row.clockIn || 'Izin'} - Menunggu Persetujuan
                                    </span>
                                    <br><small style="color:#B91C1C;font-weight:600;font-size:0.7rem;">Menunggu ditinjau</small>
                                </div>
                            `;
                            return;
                        }

                        html += `
                            <div style="padding:10px 0;border-top:1px solid var(--border-color,#e5e7eb);text-align:center;">
                                <div style="font-weight:600;font-size:0.85rem;margin-bottom:6px;">${dateStr}</div>
                                <span style="background:#D1FAE5;color:#065F46;padding:4px 12px;border-radius:20px;font-weight:600;font-size:0.78rem;">
                                    <i class="fas fa-check-circle"></i> ${row.clockIn || (statusLowerRowM === 'cuti' ? 'Cuti' : 'Izin')}
                                </span>
                                <br><small style="color:#065F46;font-weight:600;font-size:0.7rem;">Sudah ditinjau</small>
                            </div>
                        `;
                        return;
                    }

                    const coords = this._parseLatLng(row.verificationLocation);
                    const coordLabel = coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : '';
                    const lokasiHtml = coords
                        ? `<span id="loc-m-${row.id}" style="font-size:0.75rem;"><i class="fas fa-spinner fa-spin" style="color:var(--text-muted);font-size:0.7rem;"></i><small style="color:var(--text-muted);">${coordLabel}</small></span>`
                        : '<span style="color:var(--text-muted)">–</span>';
                    const fotoHtml = row.verificationPhoto
                        ? `<img src="${row.verificationPhoto}" loading="lazy" decoding="async" style="width:32px;height:32px;border-radius:50%;object-fit:cover;cursor:pointer;" onclick="adminReports.viewPhoto('${row.verificationPhoto}')">`
                        : '<span style="color:var(--text-muted)">–</span>';

                    // Sama seperti versi tabel desktop - tandai kalau skor
                    // kecocokan wajahnya kurang meyakinkan.
                    const faceFlagRawM = String(row.faceMatchFlag).toLowerCase();
                    const faceReviewBadgeM = (faceFlagRawM === 'true')
                        ? `<span onclick="adminReports.showFaceMatchInfo('${row.faceMatchScore || ''}')" style="display:inline-block;background:#FEF3C7;color:#D97706;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;white-space:nowrap;"><i class="fas fa-user-shield"></i> Review</span>`
                        : '';

                    // Status PER SESI - sama seperti versi tabel desktop.
                    const sessionStatusHtmlM = (field, actualValue) => {
                        const lbl = getSessionAttendanceLabel(this.shiftTypesConfigFull, row.shift, row.date, field, actualValue);
                        if (!lbl) return '';
                        // PERBAIKAN: sama seperti versi tabel desktop di atas.
                        const color = lbl.veryLate ? '#DC2626' : (lbl.late ? '#D97706' : '#059669');
                        return `<br><small style="color:${color};font-weight:600;font-size:0.68rem;">${lbl.text}</small>`;
                    };

                    // GPS per sesi (Masuk/Istirahat/Kembali/Pulang) - sama
                    // seperti versi tabel desktop.
                    const sessionGps = (locField) => {
                        const c = this._parseLatLng(row[locField]);
                        if (!c) return '';
                        const namaLokasi = this._nearestOfficeName(c.lat, c.lng);
                        const namaHtml = namaLokasi
                            ? `<br><small style="color:var(--text-muted);font-size:0.68rem;">${this._esc(namaLokasi)}</small>`
                            : '';
                        return ` <i class="fas fa-map-marker-alt" style="color:#10b981;cursor:pointer;font-size:0.75rem;" onclick="adminReports.openMaps(${c.lat}, ${c.lng})" title="Lihat titik GPS sesi ini"></i>${namaHtml}`;
                    };

                    // Tandai jam yang tercatat di luar radius
                    // - sama seperti versi tabel desktop, cuma sebelumnya lupa
                    // ditambahkan di kartu mobile ini.
                    const oorBadgeM = (type) => {
                        const r = this._resolveOorReport(emp.id, row, type);
                        if (!r) return '';
                        return `<br><span onclick="adminReports.showOutOfRadiusNote('${emp.id}', '${row.date}', '${type}', '${r.id}')" style="display:inline-block;margin-top:2px;background:#FEF3C7;color:#D97706;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;"><i class="fas fa-map-marker-alt"></i> Luar Radius${r.status === 'approved' ? ' ✓' : ''} <i class="fas fa-circle-info" style="font-size:0.6rem;"></i></span>`;
                    };

                    // Tandai jam yang tercatat di luar Unit Wilayah - sama
                    // seperti versi tabel desktop (oowBadge).
                    const oowBadgeM = (type) => {
                        const r = (this.outOfWilayahMap || {})[`${emp.id}|${row.date}|${type}`];
                        if (!r) return '';
                        return `<br><span onclick="adminReports.showOutOfWilayahNote('${emp.id}', '${row.date}', '${type}')" style="display:inline-block;margin-top:2px;background:#FDE68A;color:#92400E;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;"><i class="fas fa-map-signs"></i> Luar Unit Wilayah <i class="fas fa-circle-info" style="font-size:0.6rem;"></i></span>`;
                    };

                    // Sama seperti versi tabel desktop - badge Dinas Luar yang
                    // bisa diklik untuk buka dokumen Surat Tugas/SPPD.
                    const dinasLuarBadgeM = row.isDinasLuar
                        ? (row.suratTugasFileUrl
                            ? `<span onclick="window.open('${row.suratTugasFileUrl}', '_blank')" style="display:inline-block;margin-top:4px;background:#DBEAFE;color:#1D4ED8;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;cursor:pointer;" title="${this._esc(row.suratTugasTujuan || '')}"><i class="fas fa-file-lines"></i> Surat Tugas</span>`
                            : `<span style="display:inline-block;margin-top:4px;background:#DBEAFE;color:#1D4ED8;font-size:0.65rem;font-weight:600;padding:1px 6px;border-radius:10px;" title="${this._esc(row.suratTugasTujuan || '')}"><i class="fas fa-file-lines"></i> Dinas Luar</span>`)
                        : '';

                    html += `
                        <div style="padding:10px 0;border-top:1px solid var(--border-color,#e5e7eb);">
                            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                                <span style="font-weight:600;font-size:0.85rem;">${dateStr}${this._jadwalChipHtml(emp, row.date)}</span>
                                <span>${dinasLuarBadgeM}</span>
                            </div>
                            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:0.78rem;color:var(--text-muted);margin-bottom:6px;">
                                <div>Shift: <span style="color:var(--text-primary,#111);">${row.shift || '-'}</span></div>
                                <div>Masuk: <span style="color:#10b981;font-weight:600;">${this._teksSesi(row, row.clockIn)}</span>${sessionStatusHtmlM('clockIn', row.clockIn)}${sessionGps('clockInLocation')}${oorBadgeM('clockIn')}${oowBadgeM('clockIn')}${this._reAbsenBadge(row, 'clockIn')}</div>
                                <div>Istirahat: ${this._teksSesi(row, row.breakStart)}${sessionStatusHtmlM('breakStart', row.breakStart)}${sessionGps('breakStartLocation')}${oorBadgeM('breakStart')}${oowBadgeM('breakStart')}${this._reAbsenBadge(row, 'breakStart')}</div>
                                <div>Kembali: ${this._teksSesi(row, row.breakEnd)}${sessionStatusHtmlM('breakEnd', row.breakEnd)}${sessionGps('breakEndLocation')}${oorBadgeM('breakEnd')}${oowBadgeM('breakEnd')}${this._reAbsenBadge(row, 'breakEnd')}</div>
                                <div>Pulang: <span style="color:#EF4444;font-weight:600;">${this._teksSesi(row, row.clockOut)}</span>${sessionStatusHtmlM('clockOut', row.clockOut)}${sessionGps('clockOutLocation')}${oorBadgeM('clockOut')}${oowBadgeM('clockOut')}${this._reAbsenBadge(row, 'clockOut')}</div>
                            </div>
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                                <div style="flex:1;min-width:0;">${lokasiHtml}</div>
                                <div style="display:flex;gap:6px;align-items:center;flex-shrink:0;">${fotoHtml}${faceReviewBadgeM}</div>
                            </div>
                        </div>
                    `;
                });
            }
            html += `</div>`;
        });
        container.innerHTML = html;
    },

    _bindAttResize() {
        if (this._attResizeBound) return;
        this._attResizeBound = true;
        window.addEventListener('resize', () => {
            clearTimeout(this._attResizeTimer);
            this._attResizeTimer = setTimeout(() => {
                const c = document.getElementById('attendance-mobile-cards');
                if (!c || !document.getElementById('attendance-reports-body')) return;
                const shown = !!(window.matchMedia && window.matchMedia('(max-width: 576px)').matches);
                if (shown !== this._attMobileShown) this.renderAttendanceReports();
            }, 250);
        });
    },

    async _getAddressFromCoords(lat, lng) {
        // PERBAIKAN PERFORMA: cache alamat per koordinat (dan permintaan yang
        // sedang berjalan dipakai bersama), supaya koordinat yang sama tidak
        // dikirim ulang ke server geocoding tiap render/ketik.
        this._addrCache = this._addrCache || new Map();
        const key = lat.toFixed(5) + ',' + lng.toFixed(5);
        if (this._addrCache.has(key)) return this._addrCache.get(key);
        const pr = this._getAddressFromCoordsRaw(lat, lng);
        this._addrCache.set(key, pr);
        const val = await pr;
        if (val === null) this._addrCache.delete(key);
        return val;
    },

    async _getAddressFromCoordsRaw(lat, lng) {
        try {
            const res = await fetch(
                `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&accept-language=id`,
                { headers: { 'User-Agent': 'AbsensiPTTAA/1.0' } }
            );
            const data = await res.json();
            if (data && data.address) {
                const a = data.address;
                return [
                    a.road || a.pedestrian || a.footway || '',
                    a.village || a.suburb || a.neighbourhood || '',
                    a.city || a.town || a.county || ''
                ].filter(Boolean).join(', ');
            }
            return null;
        } catch (e) {
            return null;
        }
    },

    _parseLatLng(locationStr) {
        if (!locationStr) return null;
        const latMatch = locationStr.match(/latitude=(-?\d+\.?\d*)/);
        const lngMatch = locationStr.match(/longitude=(-?\d+\.?\d*)/);
        if (latMatch && lngMatch) return { lat: parseFloat(latMatch[1]), lng: parseFloat(lngMatch[1]) };
        const parts = locationStr.split(',');
        if (parts.length >= 2) {
            const lat = parseFloat(parts[0]);
            const lng = parseFloat(parts[1]);
            if (!isNaN(lat) && !isNaN(lng)) return { lat, lng };
        }
        return null;
    },

    // Rumus Haversine, sama persis dengan yang dipakai backend
    // (Attendance.gs) supaya jarak yang dihitung konsisten.
    _haversineMeters(lat1, lng1, lat2, lng2) {
        const R = 6371000; // radius bumi dalam meter
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLng = (lng2 - lng1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    },

    // Cari NAMA lokasi kantor (mis. "BNA Amuntai", "SPAM Alabio") yang
    // paling dekat dengan titik GPS sesi absen tertentu - dipakai
    // sessionGps() supaya admin lihat nama lokasinya, bukan cuma
    // koordinat mentah. Kalau belum ada lokasi kantor yang diset di
    // Settings, kembalikan null (sessionGps tetap tampil pin GPS saja).
    _nearestOfficeName(lat, lng) {
        const locations = this.officeLocations || [];
        let nearest = null;
        locations.forEach(loc => {
            const locLat = parseFloat(loc.lat);
            const locLng = parseFloat(loc.lng);
            if (isNaN(locLat) || isNaN(locLng)) return;
            const d = this._haversineMeters(lat, lng, locLat, locLng);
            if (nearest === null || d < nearest.distance) {
                nearest = { nama: loc.nama || 'Kantor', distance: d };
            }
        });
        return nearest ? nearest.nama : null;
    },

    // Sebelumnya fungsi ini menerima string mentah row.verificationLocation
    // lalu di-parse ulang pakai regex - selain rawan gagal (kalau ada
    // karakter yang bikin onclick-nya rusak, klik jadi tidak bereaksi sama
    // sekali tanpa error yang kelihatan), itu juga kerjaan dobel karena
    // koordinatnya SUDAH di-parse duluan (this._parseLatLng) untuk
    // ditampilkan di kolom LOKASI. Sekarang tinggal terima lat/lng yang
    // sudah bersih, lalu buka Google Maps PERSIS di titik itu.
    openMaps(lat, lng) {
        if (lat === undefined || lng === undefined || isNaN(lat) || isNaN(lng)) return;
        window.open(`https://www.google.com/maps?q=${lat},${lng}`, '_blank');
    },

    _esc(str) {
        return String(str || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    },

    showFaceMatchInfo(score) {
        if (!score) {
            toast.warning('Absen ini ditandai untuk ditinjau karena identitas wajah TIDAK SEMPAT diverifikasi otomatis (kemungkinan foto profil karyawan bermasalah/belum ada). Cek foto verifikasinya secara manual untuk memastikan.');
            return;
        }
        toast.warning(`Absen ini ditandai untuk ditinjau karena kecocokan wajah kurang meyakinkan. Skor jarak kecocokan: ${score} (semakin kecil = semakin mirip, ambang batas 0.55). Cek foto verifikasinya untuk memastikan.`);
    },

    // [PERBAIKAN] Cari laporan luar radius yang BENAR-BENAR milik jam di baris ini.
    // Sebelumnya badge dicocokkan hanya lewat userId|tanggal|jenis sesi, sehingga
    // laporan shift Pagi ikut menempel di baris shift Malam (tanggal & jenis sesi
    // sama) walau jam sesi di baris Malam kosong ("–") atau bukan jam itu.
    // Sekarang: (1) sesi harus punya jam, (2) jam laporan (dalam WITA, dari createdAt)
    // harus cocok dengan jam sesi (toleransi 15 menit), (3) sesi lewat tengah malam
    // (shift Malam) dicari juga di tanggal kalender berikutnya.
    // Tanggal (yyyy-mm-dd) & menit-dalam-hari laporan dalam WITA (Asia/Makassar),
    // dari createdAt (ISO UTC). Fallback ke kolom date/time bila createdAt tidak terbaca.
    _oorWita(r) {
        const t = r && r.createdAt ? new Date(r.createdAt) : null;
        if (t && !isNaN(t.getTime())) {
            try {
                const p = {};
                new Intl.DateTimeFormat('en-GB', {
                    timeZone: 'Asia/Makassar', year: 'numeric', month: '2-digit', day: '2-digit',
                    hour: '2-digit', minute: '2-digit', hour12: false
                }).formatToParts(t).forEach(x => { p[x.type] = x.value; });
                return { date: `${p.year}-${p.month}-${p.day}`, min: (parseInt(p.hour, 10) % 24) * 60 + parseInt(p.minute, 10) };
            } catch (e) { /* jatuh ke fallback */ }
        }
        const m = String(r && r.time || '').trim().match(/^(\d{1,2})[:.](\d{2})/);
        return { date: String(r && r.date || ''), min: m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null };
    },

    _resolveOorReport(userId, row, type) {
        const list = this.outOfRadiusList || {};
        const toMin = (v) => {
            const m = String(v == null ? '' : v).trim().match(/^(\d{1,2})[:.](\d{2})/);
            return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
        };
        const sesiMin = toMin(row[type]);
        if (sesiMin === null) return null; // sesi kosong / label (bukan jam) -> tanpa badge

        // Hitung selisih hari sesi ini terhadap tanggal baris (waktu "mundur" = lewat tengah malam).
        let offset = 0, prev = null;
        for (const f of ['clockIn', 'breakStart', 'breakEnd', 'clockOut']) {
            const m = toMin(row[f]);
            if (m !== null) {
                if (prev !== null && m < prev) offset++;
                prev = m;
            }
            if (f === type) break;
        }
        const dates = [row.date];
        if (offset > 0) {
            const d = new Date(row.date + 'T12:00:00');
            d.setDate(d.getDate() + offset);
            const pad = (n) => String(n).padStart(2, '0');
            dates.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
        }

        let best = null, bestDiff = Infinity;
        dates.forEach(dt => {
            (list[`${userId}|${dt}|${type}`] || []).forEach(r => {
                const rm = r._wMin;
                if (rm === null || rm === undefined) { // laporan tanpa jam terbaca: perilaku lama (cocok per tanggal baris)
                    if (dt === row.date && bestDiff === Infinity) { best = r; bestDiff = 999; }
                    return;
                }
                let diff = Math.abs(rm - sesiMin);
                diff = Math.min(diff, 1440 - diff);
                if (diff <= 15 && diff < bestDiff) { best = r; bestDiff = diff; }
            });
        });
        return best;
    },

    showOutOfRadiusNote(userId, date, type, reportId) {
        const r = (reportId && (this.outOfRadiusById || {})[String(reportId)])
            || (this.outOfRadiusMap || {})[`${userId}|${date}|${type}`];
        if (!r) return;
        const statusText = r.status === 'approved' ? `Sudah ditinjau oleh ${r.approvedBy}` : 'Menunggu ditinjau';

        const modal = document.getElementById('modal-out-of-radius-view');
        if (!modal) {
            // Fallback kalau elemen modal tidak ada di halaman ini
            alert(`Catatan Absen Luar Radius\n\n${r.userName}\n\n"${r.note}"\n\n${statusText}`);
            return;
        }

        document.getElementById('oorn-user-name').textContent = r.userName || '';
        document.getElementById('oorn-note-text').textContent = `"${r.note || ''}"`;
        document.getElementById('oorn-status-text').textContent = statusText;

        const photoWrap = document.getElementById('oorn-photo-wrap');
        const photoImg = document.getElementById('oorn-photo-img');
        if (r.photo && photoWrap && photoImg) {
            photoImg.src = r.photo;
            photoWrap.style.display = 'block';
        } else if (photoWrap) {
            photoWrap.style.display = 'none';
        }

        modal.style.display = 'flex';
    },

    closeOutOfRadiusNote() {
        const modal = document.getElementById('modal-out-of-radius-view');
        if (modal) modal.style.display = 'none';
        this.tutupPreviewOorFoto();
    },

    // [TAMBAHAN] Preview foto luar radius (klik thumbnail di modal catatan) - modal penuh di atas modal catatan.
    previewOorFoto() {
        const img = document.getElementById('oorn-photo-img');
        if (!img || !img.src) return;
        this.tutupPreviewOorFoto();
        const ov = document.createElement('div');
        ov.id = 'oorn-lightbox';
        ov.style.cssText = 'position:fixed;inset:0;z-index:10600;background:rgba(15,23,42,.82);display:flex;align-items:center;justify-content:center;padding:20px;cursor:zoom-out;';
        ov.innerHTML = '<button type="button" aria-label="Tutup" style="position:absolute;top:16px;right:16px;width:40px;height:40px;border-radius:12px;border:none;background:rgba(255,255,255,.18);color:#fff;font-size:1.1rem;cursor:pointer;"><i class="fas fa-xmark"></i></button>'
            + '<img alt="Foto luar radius" style="max-width:100%;max-height:100%;border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,.5);background:#fff;">';
        ov.querySelector('img').src = img.src;
        ov.addEventListener('click', () => this.tutupPreviewOorFoto());
        document.body.appendChild(ov);
    },
    tutupPreviewOorFoto() {
        const o = document.getElementById('oorn-lightbox');
        if (o) o.remove();
    },

    // Tampilkan catatan absen-luar-wilayah di modal view-only bersama
    // (#modal-out-of-wilayah-view, juga dipakai absensi.js untuk Riwayat
    // Absensi karyawan sendiri) - pola sama seperti showOutOfRadiusNote().
    showOutOfWilayahNote(userId, date, type) {
        const r = (this.outOfWilayahMap || {})[`${userId}|${date}|${type}`];
        if (!r) return;

        const modal = document.getElementById('modal-out-of-wilayah-view');
        if (!modal) {
            alert(`Catatan Absen Luar Unit Wilayah\n\n${r.userName}\n\n"${r.note}"`);
            return;
        }

        document.getElementById('oown-user-name').textContent = r.userName || '';
        document.getElementById('oown-note-text').textContent = `"${r.note || ''}"`;
        document.getElementById('oown-status-text').textContent =
            `Unit Wilayah: ${r.unitWilayah || '-'} · Absen di: ${r.detectedOffice || '-'}`;

        modal.style.display = 'flex';
    },

    viewAttendanceDetail(id) {
        const row = this.rawAttendance.find(r => String(r.id) === String(id));
        if (!row) return;
        const emp = this.rawEmployees.find(e => String(e.id) === String(row.userId));
        alert(`Detail Absensi\n\nKaryawan: ${emp?.name || '-'}\nTanggal: ${row.date}\nShift: ${row.shift || '-'}\nMasuk: ${row.clockIn || '-'}\nIstirahat: ${row.breakStart || '-'}\nKembali: ${row.breakEnd || '-'}\nPulang: ${row.clockOut || '-'}\nStatus: ${row.status || '-'}`);
    },

    renderJurnalReports() {
        const tbody = document.getElementById('jurnal-reports-body');
        if (!tbody) return;
        const data = this.getFilteredJurnal();
        tbody.innerHTML = data.map(row => `
            <tr>
                <td>${row.date}</td>
                <td>${row.name}</td>
                <td>${row.department}</td>
                <td>${row.tasks.substring(0, 30)}${row.tasks.length > 30 ? '...' : ''}</td>
                <td>
                    ${row.photo
                        ? `<img src="${row.photo}" class="jurnal-thumbnail" onclick="adminReports.viewPhoto('${row.photo}')" title="Klik untuk melihat">`
                        : '<span class="no-photo-cell">-</span>'
                    }
                </td>
                <td>
                    <span class="status-badge ${row.status}">
                        ${row.status === 'filled' ? 'Terisi' : 'Kosong'}
                    </span>
                </td>
                <td>
                    <button class="btn-action view" onclick="adminReports.viewJurnalDetail('${row.name}', '${row.date}')">
                        <i class="fas fa-eye"></i>
                    </button>
                </td>
            </tr>
        `).join('');
    },

    renderLeaveReports() {
        const tbody = document.getElementById('leave-reports-body');
        if (!tbody) return;

        const data = this.getFilteredLeave();

        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</td></tr>';
            this.renderLeaveMobileCards(data);
            return;
        }

        const statusLabels = { 'pending': 'Menunggu', 'asmen_approved': 'Disetujui Asmen', 'manajer_bidang_approved': 'Disetujui Manajer Bidang', 'manajer_approved': 'Disetujui Manajer', 'approved': 'Disetujui', 'rejected': 'Ditolak', 'ditunda': 'Ditunda', 'cancelled': 'Dibatalkan' };

        tbody.innerHTML = data.map(row => {
            const isKeluarKantor = row.kind === 'izin' && row.rawType === 'keluar_kantor';
            const durasiHtml = row.duration === '-' ? '-' : (isKeluarKantor ? row.duration : row.duration + ' hari');
            const needsAction = this._canActOnStage(row);

            return `
            <tr>
                <td>${row.name}</td>
                <td>${row.position}</td>
                <td>${row.type}${row.overQuotaNote ? `<br><span style="color:#D97706;font-size:0.78em;font-weight:600;"><i class="fas fa-exclamation-triangle"></i> ${row.overQuotaNote}</span>` : ''}</td>
                <td>${row.dates}</td>
                <td>${durasiHtml}</td>
                <td>${row.reason}</td>
                <td><span class="status-badge ${row.status}">${statusLabels[row.status] || row.status}</span></td>
                <td style="white-space:nowrap;">
                    <button class="btn-action view" onclick="adminReports.viewLeaveDetail('${row.kind}', '${row.id}')" title="${needsAction ? 'Tinjau & putuskan' : 'Lihat detail'}">
                        <i class="fas ${needsAction ? 'fa-stamp' : 'fa-eye'}"></i>
                    </button>
                </td>
            </tr>`;
        }).join('');

        this.renderLeaveMobileCards(data);
    },

    // Versi kartu (mobile) dari Rekap Cuti & Izin. Sebelumnya container
    // #leave-mobile-cards tidak pernah diisi sama sekali, jadi di HP
    // (yang menyembunyikan tabel dan menampilkan .mobile-cards) datanya
    // terlihat kosong padahal di desktop tabelnya terisi.
    renderLeaveMobileCards(data) {
        const container = document.getElementById('leave-mobile-cards');
        if (!container) return;

        if (!data || data.length === 0) {
            container.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-muted);">Tidak ada data</div>';
            return;
        }

        const statusLabels = { 'pending': 'Menunggu', 'asmen_approved': 'Disetujui Asmen', 'manajer_bidang_approved': 'Disetujui Manajer Bidang', 'manajer_approved': 'Disetujui Manajer', 'approved': 'Disetujui', 'rejected': 'Ditolak', 'ditunda': 'Ditunda', 'cancelled': 'Dibatalkan' };

        container.innerHTML = data.map(row => {
            const isKeluarKantor = row.kind === 'izin' && row.rawType === 'keluar_kantor';
            const durasiHtml = row.duration === '-' ? '-' : (isKeluarKantor ? row.duration : row.duration + ' hari');
            const needsAction = this._canActOnStage(row);

            return `
                <div class="mobile-card" style="margin-bottom:16px;" onclick="adminReports.viewLeaveDetail('${row.kind}', '${row.id}')">
                    <div class="mobile-card-header">
                        <span class="mobile-card-title">${row.name}</span>
                        <span class="status-badge ${row.status}">${statusLabels[row.status] || row.status}</span>
                    </div>
                    <div class="mobile-card-row">
                        <span class="mobile-card-label">Jabatan</span>
                        <span class="mobile-card-value">${row.position}</span>
                    </div>
                    <div class="mobile-card-row">
                        <span class="mobile-card-label">Jenis</span>
                        <span class="mobile-card-value">${row.type}${row.overQuotaNote ? `<br><span style="color:#D97706;font-size:0.85em;font-weight:600;"><i class="fas fa-exclamation-triangle"></i> ${row.overQuotaNote}</span>` : ''}</span>
                    </div>
                    <div class="mobile-card-row">
                        <span class="mobile-card-label">Tanggal</span>
                        <span class="mobile-card-value">${row.dates}</span>
                    </div>
                    <div class="mobile-card-row">
                        <span class="mobile-card-label">Durasi</span>
                        <span class="mobile-card-value">${durasiHtml}</span>
                    </div>
                    <div class="mobile-card-row">
                        <span class="mobile-card-label">Alasan</span>
                        <span class="mobile-card-value" style="text-align:right;max-width:60%;">${row.reason}</span>
                    </div>
                    <div style="text-align:right;margin-top:8px;">
                        <button class="btn-action view" onclick="event.stopPropagation();adminReports.viewLeaveDetail('${row.kind}', '${row.id}')" title="${needsAction ? 'Tinjau & putuskan' : 'Lihat detail'}">
                            <i class="fas ${needsAction ? 'fa-stamp' : 'fa-eye'}"></i>
                        </button>
                    </div>
                </div>`;
        }).join('');
    },

    /**
     * ============================================================
     * RANTAI APPROVAL DINAMIS (Staf / Asmen / Manajer)
     * ------------------------------------------------------------
     * Catatan penting: field row.requesterRoleTier, row.status
     * ('menunggu_tahap1' dst) dan row.stageNApproverName/Decision/Note
     * adalah skema BARU yang perlu ditambahkan di backend (Izin.gs /
     * Leave.gs). Sebelum backend diupdate, kode di bawah otomatis
     * fallback ke skema lama (pending / manager_approved / approved)
     * supaya tampilan tidak error. Sekali backend sudah kirim field
     * baru itu, stepper & riwayat di bawah akan otomatis lengkap
     * tanpa perlu ubah UI lagi.
     */
    _approvalChainFor(row) {
        const chains = {
            staf:    [{ key: 'asmen',      label: 'Asmen bidang' },   { key: 'manajer',    label: 'Manajer bidang' }, { key: 'direktur', label: 'Direktur' }],
            asmen:   [{ key: 'manajer',    label: 'Manajer bidang' }, { key: 'manajer_uk', label: 'Manajer UK' },      { key: 'direktur', label: 'Direktur' }],
            manajer: [{ key: 'direktur',   label: 'Direktur' }]
        };
        const tier = (row.requesterRoleTier || this._guessTierFromPosition(row.position) || 'staf').toLowerCase();
        return chains[tier] || chains.staf;
    },

    _guessTierFromPosition(position) {
        const p = (position || '').toLowerCase();
        if (p.includes('asisten manajer') || p.includes('asmen')) return 'asmen';
        if (p.includes('manajer')) return 'manajer';
        return 'staf';
    },

    // Index tahap yang sedang berjalan (0-based). >= chain.length berarti sudah selesai.
    _currentStageIndex(row, chain) {
        if (row.status && row.status.indexOf('menunggu_tahap') === 0) {
            return parseInt(row.status.replace('menunggu_tahap', ''), 10) - 1;
        }
        if (row.status === 'selesai' || row.status === 'approved' || row.status === 'rejected') {
            return chain.length;
        }
        if (row.status === 'manager_approved') {
            return Math.max(chain.length - 1, 0);
        }
        return 0; // 'pending' / status lain / default
    },

    _isRowFinished(row) {
        return row.status === 'selesai' || row.status === 'approved' || row.status === 'rejected';
    },

    _finalDecisionLabel(row) {
        if (row.finalDecision === 'ditolak' || row.status === 'rejected') return { text: 'Ditolak', cls: 'selesai-ditolak' };
        if (row.finalDecision === 'disetujui' || row.status === 'approved') return { text: 'Disetujui', cls: 'selesai-disetujui' };
        return null;
    },

    // Badge ringkas untuk kolom status di tabel
    _stageBadgeHtml(row) {
        const chain = this._approvalChainFor(row);
        const finished = this._finalDecisionLabel(row);
        if (finished) {
            return `<span class="stage-badge ${finished.cls}">${finished.text}</span>`;
        }
        const idx = Math.min(this._currentStageIndex(row, chain), chain.length - 1);
        const stage = chain[idx] || chain[0];
        return `<span class="stage-badge tahap-${idx + 1}">Tahap ${idx + 1} &middot; ${stage.label}</span>`;
    },

    /**
     * Bangun daftar TAHAPAN approval (stepper) yang BENAR-BENAR berlaku
     * untuk baris ini - mengikuti PERSIS cabang logika yang sama dengan
     * _getDetailedStatusLabel() di izin.js/cuti.js (bukan tebakan baru).
     * PENTING: row.rawType 'sick' bisa berarti 2 hal berbeda tergantung
     * row.kind - Sakit (izin, 1 tahap) ATAU Cuti Sakit (leave, berjenjang
     * penuh seperti Cuti Tahunan) - harus dicek row.kind dulu supaya tidak
     * salah pilih alur.
     */
    _buildApprovalStages(row) {
        const pemohonRole = row.role || 'staff';
        const bagian = row.bagian && row.bagian !== '-' ? row.bagian : '';
        const isPemohonHr = pemohonRole === 'asmen' && String(bagian).toUpperCase().trim() === 'UMUM DAN KEPEGAWAIAN';
        const manajerLabel = bagian ? `Manajer ${bagian}` : 'Manajer';

        const stage = (key, label, nameField, atField, noteField) => ({
            key, label,
            name: row[nameField] || '',
            at: row[atField] || '',
            note: row[noteField] || ''
        });
        const ASMEN        = () => stage('asmen', 'Asmen', 'asmenName', 'asmenApprovedAt', 'asmenNote');
        const MANAJER       = (label) => stage('manajer', label || manajerLabel, 'managerName', 'managerApprovedAt', 'managerNote');
        const MANAJER_UMUM  = () => stage('hrManajer', 'Manajer Umum dan Kepegawaian', 'hrManagerName', 'hrManagerApprovedAt', 'hrManagerNote');
        const DIREKTUR      = () => stage('direktur', 'Direktur', 'directorName', 'directorApprovedAt', 'directorNote');

        const isIzin = row.kind === 'izin';
        let order;
        if (isIzin && row.rawType === 'sick') {
            // Sakit: cuma 1 tahap sesuai role pemohon.
            if (pemohonRole === 'staff')      order = [ASMEN()];
            else if (pemohonRole === 'asmen') order = [MANAJER()];
            else                              order = [DIREKTUR()];
        } else if (isIzin && row.rawType === 'keluar_kantor') {
            order = (pemohonRole === 'manajer') ? [DIREKTUR()] : [MANAJER()];
        } else if (pemohonRole === 'manajer') {
            order = [DIREKTUR()];
        } else if (pemohonRole === 'asmen') {
            order = isPemohonHr
                ? [MANAJER('Manajer Umum dan Kepegawaian'), DIREKTUR()]
                : [MANAJER(), MANAJER_UMUM(), DIREKTUR()];
        } else if (!isIzin) {
            // Cuti, pemohon staff: TETAP 2 tahap Manajer terpisah kalau
            // bukan dari bagian Umum & Kepegawaian (beda dari Izin Harian
            // yang cuma 1 tahap Manajer) - lihat Leave.gs approveLeaveData.
            // Pemohon staff dari bagian Umum & Kepegawaian: Manajer bidang =
            // Manajer Umum & Kepegawaian (orang yang sama) -> cukup 1 tahap
            // Manajer, sama seperti tampilan di halaman Cuti user & Approval
            // Direktur (cuti.js _buildApprovalStages). isPemohonHr di atas
            // hanya berlaku utk Asmen, jadi cek bagiannya langsung di sini.
            const isBagianHr = String(bagian).toUpperCase().trim() === 'UMUM DAN KEPEGAWAIAN';
            order = isBagianHr
                ? [ASMEN(), MANAJER('Manajer Umum dan Kepegawaian'), DIREKTUR()]
                : [ASMEN(), MANAJER(), MANAJER_UMUM(), DIREKTUR()];
        } else {
            // Izin Harian, pemohon staff - berjenjang penuh (1 tahap Manajer saja).
            order = [ASMEN(), MANAJER(), DIREKTUR()];
        }

        const isStoppedEarly = row.status === 'rejected' || row.status === 'ditolak' || row.status === 'ditunda' || row.status === 'cancelled';
        let currentAssigned = false;
        return order.map(s => {
            if (s.name) return Object.assign({}, s, { state: 'done' });
            if (isStoppedEarly) return Object.assign({}, s, { state: 'skipped' });
            if (!currentAssigned) { currentAssigned = true; return Object.assign({}, s, { state: 'current' }); }
            return Object.assign({}, s, { state: 'upcoming' });
        });
    },

    // [TAMBAHAN] Keputusan tahap Direktur yang diambil ADMIN (mewakili)
    // tercatat dengan nama literal "Admin" (lihat submitApproval() di
    // bawah) - helper ini mengenali penanda itu supaya teks statusnya
    // jadi "Disetujui atau diwakilkan oleh Admin", bukan "Disetujui oleh
    // Direktur"/"Disetujui oleh Admin" polos.
    _isAdminProxy(name) {
        return String(name || '').trim().toLowerCase() === 'admin';
    },

    _formatStageDateTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        const months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'];
        const jam = String(d.getHours()).padStart(2, '0');
        const menit = String(d.getMinutes()).padStart(2, '0');
        return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${jam}.${menit}`;
    },

    // Stepper visual di dalam modal detail (dipakai viewLeaveDetail via
    // _renderApprovalHistory di bawah) - menggantikan versi lama yang
    // berdasarkan field yang tidak pernah ada (stage1ApproverName dkk).
    _renderApprovalHistory(row) {
        const stages = this._buildApprovalStages(row);
        const icon = { done: 'fa-check', current: 'fa-hourglass-half', upcoming: 'fa-circle', skipped: 'fa-xmark' };
        const stepsHtml = stages.map(s => `
            <div class="approval-step ${s.state}">
                <div class="approval-step-icon"><i class="fas ${icon[s.state]}"></i></div>
                <div class="approval-step-body">
                    <div class="approval-step-label">${s.label}</div>
                    <div class="approval-step-status">
                        ${s.state === 'done'
                            ? `${(s.key === 'direktur' && this._isAdminProxy(s.name)) ? 'Disetujui atau diwakilkan oleh' : 'Disetujui oleh'} <strong>${s.name}</strong>${s.at ? ' &middot; ' + this._formatStageDateTime(s.at) : ''}`
                            : s.state === 'current' ? 'Menunggu persetujuan...'
                            : s.state === 'skipped' ? 'Tidak dilanjutkan'
                            : 'Menunggu tahap sebelumnya'}
                    </div>
                    ${s.note ? `<div class="approval-step-note rn-view">${richNote.view(s.note)}</div>` : ''}
                </div>
            </div>`).join('');

        let footerHtml = '';
        if (row.status === 'rejected') {
            footerHtml = `<div class="approval-step-final rejected"><i class="fas fa-ban"></i> Pengajuan ini ditolak${this._isAdminProxy(row.rejectedBy) ? ' atau diwakilkan oleh Admin' : (row.rejectedByRole ? ' oleh ' + row.rejectedByRole : '')}${row.rejectedNote ? ': "' + richNote.plain(row.rejectedNote) + '"' : ''}</div>`;
        } else if (row.status === 'ditunda') {
            footerHtml = `<div class="approval-step-final postponed"><i class="fas fa-pause-circle"></i> ${this._isAdminProxy(row.directorName) ? 'Ditunda atau diwakilkan oleh Admin' : 'Ditunda oleh Direktur'}${row.tundaSampai ? ' sampai ' + row.tundaSampai : ''}${row.directorNote ? ': "' + richNote.plain(row.directorNote) + '"' : ''}</div>`;
        } else if (row.status === 'cancelled') {
            footerHtml = `<div class="approval-step-final cancelled"><i class="fas fa-ban"></i> Dibatalkan oleh pemohon${row.cancelledNote ? ': "' + row.cancelledNote + '"' : ''}</div>`;
        }
        return `<div class="approval-stepper">${stepsHtml}</div>${footerHtml}`;
    },

    // Sementara pakai auth.isManager()/isAdmin() sampai backend kirim data
    // role+bidang approver per tahap untuk pencocokan yang presisi.
    // Halaman "Rekap Cuti & Izin" ini VIEW-ONLY (rekap saja). Approve/tolak
    // yang sebenarnya sekarang dilakukan lewat halaman khusus Approval Asmen /
    // Approval Manajer / Approval Direktur (lihat izin.js), yang sudah pakai
    // role 'asmen'/'manajer'/'direktur' - bukan 'manager'/'admin' seperti di
    // sini. Dibiarkan selalu false supaya tombol Setuju/Tolak tidak muncul lagi
    // di modal ini (menghindari admin approve dari tempat yang salah).
    _canActOnStage(row) {
        return false;
    },

    // Form catatan wajib + tombol Setuju/Tolak (dipakai di dalam modal detail)
    _renderApprovalActions(row) {
        if (!this._canActOnStage(row)) return '';
        const boxId = `approval-note-${row.kind}-${row.id}`;
        return `
            <div class="approval-note-box">
                <label>Catatan (wajib)</label>
                <textarea id="${boxId}" placeholder="Tulis catatan pertimbangan..."></textarea>
            </div>
            <div style="display:flex; gap:8px; margin-top:10px;">
                <button class="btn-action" style="flex:1;background:#EF4444;color:#fff;" onclick="adminReports.submitDecision('${row.kind}', '${row.id}', 'tolak')">
                    <i class="fas fa-times"></i> Tolak
                </button>
                <button class="btn-action" style="flex:1;background:#10B981;color:#fff;" onclick="adminReports.submitDecision('${row.kind}', '${row.id}', 'setuju')">
                    <i class="fas fa-check"></i> Setuju
                </button>
            </div>
        `;
    },

    async submitDecision(kind, id, decision) {
        const boxId = `approval-note-${kind}-${id}`;
        const noteEl = document.getElementById(boxId);
        const note = noteEl ? noteEl.value.trim() : '';

        if (!note) {
            toast.error('Catatan wajib diisi sebelum menyetujui atau menolak');
            if (noteEl) { noteEl.classList.add('input-error'); noteEl.focus(); }
            return;
        }

        if (!confirm(decision === 'setuju' ? 'Setujui pengajuan ini?' : 'Tolak pengajuan ini? Catatan tetap akan diteruskan ke tahap berikutnya.')) return;

        const user = auth.getCurrentUser();
        const approver = {
            id: user?.id,
            name: user?.name || '',
            nik: user?.nik || '',
            role: auth.isManager() ? 'manager' : 'admin',
            // Field berikut (decision, note) dikirim untuk backend skema baru.
            // Backend saat ini mungkin belum membacanya — lihat catatan di atas.
            decision,
            note
        };

        try {
            const call = decision === 'tolak'
                ? (kind === 'leave' ? api.rejectLeave(id, approver) : api.rejectIzin(id, approver))
                : (kind === 'leave' ? api.approveLeave(id, approver) : api.approveIzin(id, approver));
            const result = await call;

            if (result.success) {
                toast.success(decision === 'setuju' ? 'Catatan persetujuan tersimpan' : 'Catatan penolakan tersimpan, diteruskan ke tahap berikutnya');
                document.getElementById('modal-detail-leave') && (document.getElementById('modal-detail-leave').style.display = 'none');
                await this.loadData();
                this.renderLeaveReports();
            } else {
                toast.error(result.error || 'Gagal menyimpan keputusan');
            }
        } catch (e) {
            console.error('Error submitDecision:', e);
            toast.error('Terjadi kesalahan');
        }
    },

    // [TAMBAHAN 2026-09-10] Muat pustaka SheetJS HANYA saat tombol "Export
    // Excel" benar-benar diklik (bukan dimuat duluan di index.html untuk
    // semua orang) - pola & sumber CDN-nya PERSIS sama dengan
    // _ensureXlsxLib() di jadwal-jaga-operator.js (constructor object yang
    // beda, jadi tidak bisa dipakai bareng, harus salinan sendiri di sini).
    // Kalau XLSX sudah termuat (mis. karena Jadwal Jaga Operator sudah
    // dibuka duluan di sesi ini), langsung dipakai ulang, tidak diunduh dobel.
    _ensureXlsxLib() {
        if (typeof XLSX !== 'undefined') return Promise.resolve();
        if (this._xlsxLoadPromise) return this._xlsxLoadPromise;
        this._xlsxLoadPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('Gagal memuat pustaka pembuat Excel.'));
            document.head.appendChild(script);
        });
        return this._xlsxLoadPromise;
    },

    exportToExcel(type) {
        // [PERBAIKAN 2026-09-10, permintaan admin] Khusus 'attendance':
        // sebelumnya cuma dump data mentah per-baris absensi ke CSV - admin
        // minta formatnya disamakan dengan hasil "Cetak" (1 baris per
        // karyawan, rekap bulanan) DAN filenya jadi .xlsx asli (bukan CSV
        // yang diganti nama ekstensinya). Jurnal & Cuti/Izin TIDAK diubah -
        // masih .csv seperti sebelumnya, tidak diminta.
        if (type === 'attendance') {
            this._exportAttendanceXlsx();
            return;
        }
        let data = [];
        let filename = '';
        switch (type) {
            case 'jurnal': data = this.getFilteredJurnal(); filename = 'Rekap_Jurnal.csv'; break;
            case 'leave': data = this.getFilteredLeave(); filename = 'Rekap_Cuti_Izin.csv'; break;
        }
        const csv = this.convertToCSV(data);
        this.downloadFile(csv, filename, 'text/csv');
        toast.success(`Data berhasil diexport ke ${filename}`);
    },

    // [TAMBAHAN 2026-09-10] Export "Rekap Absensi" ke file .xlsx ASLI
    // (bukan CSV) dengan susunan PERSIS sama seperti halaman Cetak: judul
    // laporan + periode, header 12 kolom, 1 baris per karyawan, lalu box
    // ringkasan di bawahnya - datanya diambil dari
    // _buildAttendanceRekapBulananData()/_buildAttendanceSummaryData() yang
    // SAMA PERSIS dipakai halaman Cetak, supaya angkanya tidak mungkin beda.
    //
    // CATATAN JUJUR: pustaka SheetJS versi gratis yang dipakai di browser
    // (xlsx.full.min.js dari CDN) TIDAK mendukung menulis warna latar/garis
    // tabel ke file .xlsx (fitur itu cuma ada di versi SheetJS Pro
    // berbayar) - beda dengan hasil "Cetak" yang full HTML/CSS jadi bisa
    // berwarna. Jadi file .xlsx ini SUSUNAN & ISI datanya sama persis
    // (judul digabung/merge, kolom sama, baris sama), tapi TANPA warna
    // oranye/garis tebal seperti di kertas cetak - polos hitam-putih
    // standar Excel. Kalau nanti warnanya juga wajib sama, perlu pustaka
    // berbayar atau digenerate dari server (Apps Script SpreadsheetApp),
    // bukan dari browser.
    async _exportAttendanceXlsx() {
        try {
            await this._ensureXlsxLib();
        } catch (e) {
            toast.error(e.message || 'Gagal memuat pustaka Excel.');
            return;
        }

        const { periodeLabel, rows } = this._buildAttendanceRekapBulananData();
        const summary = this._buildAttendanceSummaryData();

        const HEADERS = ['NO','NAMA','JABATAN','HADIR','HADIR TERLAMBAT','TANPA KABAR (Kali)','TERLAMBAT (Kali)','Keluar Kantor','SAKIT (Hari)','IZIN (Hari)','Hari Cuti','Keterangan Cuti'];

        const aoa = [];
        aoa.push(['LAPORAN DAFTAR REKAP ABSEN PEGAWAI']);
        aoa.push([periodeLabel]);
        aoa.push(HEADERS);
        rows.forEach(r => {
            aoa.push([
                r.no, r.nama, r.jabatan, r.hadir || '', r.hadirTerlambat || '',
                r.tanpaKabar || '', r.terlambat || '', r.kendali || '',
                r.sakit || '', r.izinHarian || '', r.cuti || '', r.keteranganCuti || ''
            ]);
        });

        // Baris kosong pemisah, lalu box ringkasan (persis konten di bawah
        // hasil Cetak) - ditaruh memanjang ke bawah (bukan ke samping)
        // supaya tidak perlu mengatur ulang lebar kolom tambahan.
        aoa.push([]);
        aoa.push([`Absen Karyawan ${summary.periodeLabel}`]);
        aoa.push(['Tanpa Kabar', summary.tanpaKabar || '']);
        aoa.push(['Terlambat', summary.terlambat]);
        aoa.push(['Kendali', summary.kendali]);
        aoa.push(['Sakit', summary.sakit]);
        aoa.push(['Izin', summary.izinHarian]);
        aoa.push(['cuti', summary.cuti]);
        aoa.push(['Total', summary.total]);

        const ws = XLSX.utils.aoa_to_sheet(aoa);

        // Gabung (merge) baris judul & periode selebar 12 kolom, sama
        // seperti colspan="12" di versi HTML/Cetak.
        ws['!merges'] = [
            { s: { r: 0, c: 0 }, e: { r: 0, c: 11 } },
            { s: { r: 1, c: 0 }, e: { r: 1, c: 11 } },
        ];

        // Lebar kolom disesuaikan supaya NAMA/JABATAN/Keterangan Cuti tidak
        // terlalu sempit (mengikuti proporsi lebar di tampilan Cetak).
        ws['!cols'] = [
            { wch: 5 }, { wch: 28 }, { wch: 26 }, { wch: 8 }, { wch: 10 },
            { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 10 },
            { wch: 10 }, { wch: 24 }
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Rekap Absensi');

        const BULAN_NAMA = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        const now = new Date();
        const filename = `Rekap_Absensi_${BULAN_NAMA[now.getMonth()]}_${now.getFullYear()}.xlsx`;

        XLSX.writeFile(wb, filename);
        toast.success(`Data berhasil diexport ke ${filename}`);
    },

    // [TAMBAHAN] Export DETAIL Rekap Absensi ke .xlsx - isinya sama dengan
    // tabel di layar (per karyawan, per hari): Tanggal, Shift, Masuk,
    // Istirahat, Kembali, Pulang + Status per sesi dan Status keseluruhan
    // hari. Kolom Lokasi & Foto sengaja tidak diikutkan. Mengikuti SEMUA
    // filter yang sedang aktif (nama, bagian, unit wilayah, jenis jadwal,
    // bulan, dari/sampai tanggal) dan memakai fungsi label yang SAMA dengan
    // tampilan layar (getSessionAttendanceLabel), jadi statusnya pasti sama.
    // Sheet 1 "Detail Absensi" = data per hari, Sheet 2 "Ringkasan" = total
    // per karyawan (Hadir/Terlambat/Hadir Terlambat/Tidak Hadir/Total).
    async _exportAttendanceDetailXlsx() {
        try {
            await this._ensureXlsxLib();
        } catch (e) {
            toast.error(e.message || 'Gagal memuat pustaka Excel.');
            return;
        }

        const { month, name, bagian, jadwal, unitWilayah, dateFrom, dateTo } = this.filters.attendance;
        const MONTHS_SHORT = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'];
        const BULAN_NAMA = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

        let employees = [...(this.rawEmployees || [])];
        if (bagian) employees = employees.filter(e => e.bagian === bagian);
        if (jadwal) employees = employees.filter(e => e.shift === jadwal);
        if (unitWilayah) employees = employees.filter(e => e.unitWilayah === unitWilayah);
        if (name) employees = employees.filter(e => String(e.name || '').toLowerCase().includes(name.toLowerCase()));
        employees.sort((a, b) => {
            const deptCompare = String(a.department || '').localeCompare(String(b.department || ''));
            if (deptCompare !== 0) return deptCompare;
            return String(a.name || '').localeCompare(String(b.name || ''));
        });

        if (employees.length === 0) {
            toast.error('Tidak ada data karyawan untuk diexport');
            return;
        }

        const cfg = this.shiftTypesConfigFull;
        const FIELDS = ['clockIn', 'breakStart', 'breakEnd', 'clockOut'];
        const SPECIAL = ['Tidak Hadir', 'Hadir (Kendala Teknis)', 'Menunggu Approval', 'SPK'];

        // Status 1 sesi: label dari jadwal (Hadir Tepat Waktu/Hadir
        // Terlambat/Terlambat/Pulang) atau nilai khusus (Tidak Hadir, dst).
        const sessionStatus = (row, field) => {
            const val = row[field];
            if (!val) return '';
            if (SPECIAL.includes(val)) return val;
            const lbl = (cfg && typeof getSessionAttendanceLabel === 'function')
                ? getSessionAttendanceLabel(cfg, row.shift, row.date, field, val)
                : null;
            return lbl ? lbl.text : '';
        };

        // Status keseluruhan hari: yang terburuk dari sesi-sesi yang ada.
        const dayStatus = (row, statuses, fields) => {
            if (statuses.clockIn === 'Tidak Hadir') return 'Tidak Hadir';
            if (statuses.clockIn === 'SPK') return 'SPK';
            if (statuses.clockIn === 'Menunggu Approval') return 'Menunggu Approval';
            if (statuses.clockIn === 'Hadir (Kendala Teknis)') return 'Hadir (Kendala Teknis)';
            if (!row.clockIn) return '-';
            const all = (fields || FIELDS).map(f => statuses[f]);
            if (all.includes('Terlambat')) return 'Terlambat';
            if (all.includes('Hadir Terlambat')) return 'Hadir Terlambat';
            if (all.includes('Tidak Hadir')) return 'Hadir (Ada Sesi Tidak Hadir)';
            return 'Hadir Tepat Waktu';
        };

        const HEADERS = ['NO','NAMA KARYAWAN','BAGIAN','JABATAN','TANGGAL','SHIFT',
            'MASUK','STATUS MASUK','ISTIRAHAT','STATUS ISTIRAHAT','KEMBALI','STATUS KEMBALI','PULANG','STATUS PULANG','STATUS'];

        const detailAoa = [];
        const ringkasAoa = [['NO','NAMA KARYAWAN','BAGIAN','JABATAN','JENIS JADWAL','HADIR','TERLAMBAT','HADIR TERLAMBAT','TIDAK HADIR','TOTAL HARI']];
        let no = 0;

        employees.forEach((emp, empIdx) => {
            let rows = (this.rawAttendance || []).filter(r => String(r.userId) === String(emp.id));
            if (typeof PotonganAbsensi !== 'undefined') rows = PotonganAbsensi.tandaiPulangTRD(rows);
            rows = this._applyAttendanceDateFilters(rows, month, dateFrom, dateTo);

            // Hitungan ringkasan - aturan SAMA dengan badge di layar.
            // [PERBAIKAN 2026-12-21] hitung dari LABEL sesi (sama dgn badge di layar) - lihat hitungTerlambatSesi() di session-status.js
            const totalTerlambat = (typeof hitungTerlambatSesi === 'function' ? hitungTerlambatSesi(cfg, rows, this._rekapAbaikanIstirahat(emp)) : null) ?? (rows.filter(r => ['terlambat','late'].includes(String(r.status||'').toLowerCase())).length
                + ((typeof countBreakSessionsVeryLate === 'function' && !this._rekapAbaikanIstirahat(emp)) ? countBreakSessionsVeryLate(cfg, rows) : 0));
            const SESI_HITUNG = this._rekapSesiFields(emp); // TRD: hanya Masuk & Pulang
            let totalHadir = rows.filter(r => ['hadir','ontime','terlambat','late','izin','cuti'].includes(String(r.status||'').toLowerCase())).length;
            let totalHadirTerlambat = 0;
            if (cfg) {
                rows.forEach(r => {
                    const st = String(r.status || '').toLowerCase();
                    if (!isAttendanceRowCountable(st)) return;
                    SESI_HITUNG.forEach(f => {
                        if (!r[f]) return;
                        const lbl = getSessionAttendanceLabel(cfg, r.shift, r.date, f, r[f]);
                        if (lbl && lbl.text === 'Hadir Terlambat') totalHadirTerlambat++;
                    });
                });
            }
            let totalTidakHadir = 0;
            rows.forEach(r => {
                // Per HARI: lihat catatan di tampilan Rekap Absensi.
                const sudahTerhitungHadir = ['hadir', 'ontime', 'terlambat', 'late', 'izin', 'cuti'].includes(String(r.status || '').toLowerCase());
                let adaSesiHadirKhusus = false;
                SESI_HITUNG.forEach(f => {
                    const v = r[f];
                    if (v === 'Tidak Hadir') totalTidakHadir++;
                    else if (v === 'Hadir (Kendala Teknis)' || v === 'SPK') adaSesiHadirKhusus = true;
                });
                if (adaSesiHadirKhusus && !sudahTerhitungHadir) totalHadir++;
            });
            ringkasAoa.push([empIdx + 1, emp.name || '-', emp.bagian || '-', emp.position || '-', emp.shift || '-',
                totalHadir, totalTerlambat, totalHadirTerlambat, totalTidakHadir, rows.length]);

            // Baris detail (termasuk izin yang masih menunggu persetujuan,
            // sama seperti di layar).
            const pendingRows = this._buildPendingIzinRowsForEmployee(emp.id, month);
            rows = [...rows, ...pendingRows];
            rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));

            rows.forEach(row => {
                const [y, m, d] = (row.date || '').split('-');
                const dateStr = (y && m && d) ? `${d} ${MONTHS_SHORT[parseInt(m, 10) - 1]} ${y}` : '-';
                no++;
                const base = [no, emp.name || '-', emp.bagian || '-', emp.position || '-', dateStr];

                if (row._syntheticPendingIzin) {
                    detailAoa.push([...base, emp.shift || '-', '–','','–','','–','','–','', `${row._pendingIzinLabel} - Menunggu Persetujuan`]);
                    return;
                }

                const stLower = String(row.status || '').toLowerCase();
                if (stLower === 'izin' || stLower === 'cuti') {
                    let pending = false;
                    if (row.excusedRefType === 'izin' && row.excusedRefId) {
                        const linked = (this.rawIzin || []).find(i => String(i.id) === String(row.excusedRefId));
                        if (linked && linked.status && linked.status !== 'approved' && linked.status !== 'rejected') pending = true;
                    }
                    const label = row.clockIn || (stLower === 'cuti' ? 'Cuti' : 'Izin');
                    detailAoa.push([...base, row.shift || '-', '–','','–','','–','','–','',
                        pending ? `${label} - Menunggu Persetujuan` : label]);
                    return;
                }

                const sts = {};
                FIELDS.forEach(f => { sts[f] = sessionStatus(row, f); });
                detailAoa.push([...base, row.shift || '-',
                    row.clockIn || '–', sts.clockIn,
                    row.breakStart || '–', sts.breakStart,
                    row.breakEnd || '–', sts.breakEnd,
                    row.clockOut || '–', sts.clockOut,
                    dayStatus(row, sts, this._rekapSesiFields(emp))]);
            });
        });

        let periodeLabel;
        if (month) {
            const [y, m] = month.split('-');
            periodeLabel = `BULAN ${(BULAN_NAMA[parseInt(m, 10) - 1] || m).toUpperCase()} ${y}`;
        } else if (dateFrom || dateTo) {
            const fromLabel = dateFrom ? dateTime.formatDate(dateFrom, 'dmy') : '...';
            const toLabel = dateTo ? dateTime.formatDate(dateTo, 'dmy') : '...';
            periodeLabel = `PERIODE ${fromLabel} - ${toLabel}`;
        } else {
            periodeLabel = 'SELURUH DATA';
        }

        const aoa = [['REKAP ABSENSI DETAIL PEGAWAI'], [periodeLabel], HEADERS, ...detailAoa];
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!merges'] = [
            { s: { r: 0, c: 0 }, e: { r: 0, c: HEADERS.length - 1 } },
            { s: { r: 1, c: 0 }, e: { r: 1, c: HEADERS.length - 1 } },
        ];
        ws['!cols'] = [
            { wch: 5 }, { wch: 28 }, { wch: 24 }, { wch: 26 }, { wch: 13 }, { wch: 24 },
            { wch: 9 }, { wch: 18 }, { wch: 11 }, { wch: 18 }, { wch: 9 }, { wch: 18 },
            { wch: 9 }, { wch: 14 }, { wch: 28 }
        ];
        ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 2, c: 0 }, e: { r: Math.max(aoa.length - 1, 2), c: HEADERS.length - 1 } }) };

        const ws2 = XLSX.utils.aoa_to_sheet(ringkasAoa);
        ws2['!cols'] = [{ wch: 5 }, { wch: 28 }, { wch: 24 }, { wch: 26 }, { wch: 24 },
            { wch: 8 }, { wch: 11 }, { wch: 17 }, { wch: 12 }, { wch: 11 }];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Detail Absensi');
        XLSX.utils.book_append_sheet(wb, ws2, 'Ringkasan');

        let suffix;
        if (month) {
            const [y, m] = month.split('-');
            suffix = `${BULAN_NAMA[parseInt(m, 10) - 1] || m}_${y}`;
        } else if (dateFrom || dateTo) {
            suffix = `${dateFrom || 'awal'}_sd_${dateTo || 'akhir'}`;
        } else {
            suffix = 'Semua';
        }
        const filename = `Rekap_Absensi_Detail_${suffix}.xlsx`;

        XLSX.writeFile(wb, filename);
        toast.success(`Data berhasil diexport ke ${filename}`);
    },

    convertToCSV(data) {
        if (data.length === 0) return '';
        const headers = Object.keys(data[0]);
        const rows = data.map(row => headers.map(h => `"${row[h]}"`).join(','));
        return [headers.join(','), ...rows].join('\n');
    },

    downloadFile(content, filename, contentType) {
        const blob = new Blob([content], { type: contentType });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    },

    printReport(type) {
        const titles = { attendance: 'Rekap Absensi Karyawan', jurnal: 'Rekap Jurnal Kerja', leave: 'Rekap Cuti & Izin' };
        const tableId = { attendance: 'attendance-reports-table', jurnal: 'jurnal-reports-table', leave: 'leave-reports-table' };
        const table = document.getElementById(tableId[type]);
        if (!table) return;

        // PENAMBAHAN (2026-09-09): khusus format cetak "Rekap Absensi
        // Karyawan" - panel Nama Karyawan (avatar + nama + departemen +
        // badge Hadir/Terlambat/dst) yang tadinya jadi baris header PENUH
        // (colspan) DI ATAS tabel Tanggal/Shift/dst, dipindah jadi panel DI
        // KIRI, di samping tabelnya. HANYA menata ulang POSISI blok itu di
        // versi cetak saja - tampilan di LAYAR (renderAttendanceReports())
        // SAMA SEKALI TIDAK diubah/disentuh, begitu juga format cetak untuk
        // Jurnal & Cuti/Izin (masih persis seperti sebelumnya). Lihat
        // _buildAttendancePrintHtml() di bawah.
        // PERBAIKAN (2026-09-10, permintaan admin): format cetak "Rekap
        // Absensi Karyawan" sebelumnya masih tabel detail HARIAN per
        // karyawan (Tanggal/Shift/Masuk/dst, dari _buildAttendancePrintHtml
        // di atas) - admin minta formatnya disamakan dengan rekap Excel
        // manual yang selama ini dipakai: 1 BARIS PER KARYAWAN berisi
        // rekap satu bulan (NO/NAMA/JABATAN/TANPA KABAR/TERLAMBAT/KENDALI/
        // SAKIT/IZIN/Hari Cuti/Keterangan Cuti), bukan rincian per hari.
        // _buildAttendancePrintHtml() (tabel detail harian) TIDAK dihapus
        // dari file ini - cuma tidak dipakai lagi di sini - supaya kalau
        // suatu saat format detail harian ini dibutuhkan lagi, tidak perlu
        // ditulis ulang dari nol. Jurnal & Cuti/Izin tetap seperti
        // sebelumnya, tidak disentuh.
        const printBodyHtml = (type === 'attendance') ? this._buildAttendanceRekapBulananHtml() : table.outerHTML;

        // [TAMBAHAN] Tabel ringkasan "Absen Karyawan Bulan ..." di paling
        // bawah halaman cetak Rekap Absensi (meniru rekap manual Excel admin:
        // Tanpa Kabar/Hadir/Hadir Terlambat/Terlambat/Kendali/Sakit/Izin/
        // cuti/Total - "Kendali" = Izin Keluar Kantor). HANYA ditambahkan
        // untuk type 'attendance' - format cetak Jurnal & Cuti/Izin tidak
        // disentuh sama sekali. Lihat _buildAttendanceSummaryHtml() di bawah.
        const summaryHtml = (type === 'attendance') ? this._buildAttendanceSummaryHtml() : '';

        const printWindow = window.open('', '_blank');
        printWindow.document.write(`
            <!DOCTYPE html><html><head>
            <title>${titles[type]}</title>
            <style>
                /* [PERBAIKAN 2026-09-10, permintaan admin] Khusus untuk Rekap
                   Absensi: tabelnya 12 kolom, kepanjangan untuk kertas portrait
                   - kolom paling kanan (Keterangan Cuti dst) jadi terdorong
                   keluar area cetak sehingga garis tepi kanannya hilang di
                   sebagian baris. Dicetak landscape + table-layout:fixed supaya
                   SEMUA kolom selalu muat dalam lebar kertas, tidak ada lagi
                   yang terpotong. Jurnal & Cuti/Izin ikut landscape juga (tidak
                   masalah untuk tabel yang lebih sempit). */
                @page { size: landscape; margin: 10mm 8mm; }
                body { font-family: Arial, sans-serif; font-size: 11px; margin: 12px; }
                h2 { text-align: center; margin-bottom: 4px; }
                p { text-align: center; color: #666; margin-bottom: 16px; }
                table { width: 100%; table-layout: fixed; border-collapse: collapse; }
                th, td { border: 1px solid #000; padding: 6px 8px; text-align: left; vertical-align: middle; word-wrap: break-word; overflow-wrap: break-word; }
                /* Judul kolom (NO/NAMA/JABATAN/dst) & judul tabel sebelumnya
                   putih di atas latar oranye - tidak semua browser mencetak
                   warna latar itu (tergantung setting "Print backgrounds"),
                   jadi tulisannya kelihatan pudar/abu-abu. Sekarang dipaksa
                   HITAM supaya selalu terbaca jelas apa pun setting cetaknya. */
                th { background: #f59e0b; color: #000; font-weight: 600; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                tr:nth-child(even) { background: #f9f9f9; }
                /* [PERBAIKAN 2026-09-10, permintaan admin] Baris dengan NAMA/
                   JABATAN panjang jadi 2-3 baris teks (tinggi baris membesar) -
                   kalau baris seperti itu jatuh persis di batas halaman,
                   browser bisa memotongnya jadi dua bagian, dan garis tepi sel
                   yang terpotong itu hilang. page-break-inside:avoid memaksa
                   satu baris tabel SELALU pindah utuh ke halaman berikutnya
                   kalau tidak cukup muat, tidak pernah dipotong di tengah. */
                tr { page-break-inside: avoid; break-inside: avoid; }
                img { display: none; } button { display: none; }
            </style>
            </head><body>
            ${type === 'attendance' ? '' : `
            <h2>PT. Tirta Agung Amuntai</h2>
            <p>${titles[type]} — Dicetak: ${new Date().toLocaleDateString('id-ID', {day:'numeric',month:'long',year:'numeric'})}</p>
            `}
            ${printBodyHtml}
            ${summaryHtml}
            </body></html>
        `);
        printWindow.document.close();
        printWindow.focus();
        setTimeout(() => { printWindow.print(); }, 500);

        // PERBAIKAN (2026-09-10, dilaporkan admin): setelah menekan tombol
        // Cetak (buka tab/jendela baru berisi halaman cetak ini) lalu
        // kembali ke tab aplikasi utama, halaman utama jadi TIDAK BISA
        // discroll lagi. Ini BUKAN kode kita yang mengunci scroll -
        // printReport() di atas tidak pernah menyentuh
        // document.body.style.overflow milik tab utama sama sekali, cuma
        // menulis ke DOCUMENT TAB BARU yang terpisah (printWindow). Ini
        // kuirk lama di Chrome/Edge: saat dialog cetak NATIVE browser
        // muncul dari sebuah popup yang masih terhubung ke tab pembukanya
        // (window.open TANPA 'noopener' - di atas memang harus tanpa itu,
        // karena referensinya dipakai untuk document.write()/print() di
        // atas), browser kadang salah "membekukan" ukuran/scroll viewport
        // TAB PEMBUKANYA juga selama dialog cetak itu terbuka, dan tidak
        // selalu mengembalikannya dengan benar setelah dialog ditutup.
        // Sebagai jaring pengaman: begitu tab aplikasi utama ini kembali
        // aktif (fokus lagi) setelah tombol Cetak ditekan, style overflow
        // milik <html>/<body> dipaksa dikosongkan lagi (balik ke aturan
        // CSS normal) - memperbaiki scroll yang sempat "macet" itu.
        // Listener dilepas lagi setelah 1x jalan (once: true) supaya tidak
        // ikut campur di event focus lain yang tidak berhubungan dengan
        // Cetak (mis. modal lain yang memang sengaja mengunci scroll).
        // PERBAIKAN LANJUTAN (2026-09-10): percobaan pertama (reset
        // overflow di <html>/<body>) ternyata TIDAK cukup - container yang
        // BENAR-BENAR mengatur scroll di layout aplikasi ini adalah
        // #page-content (overflow-y:auto, lihat css/main.css), BUKAN
        // <body> (yang overflow-y-nya default/tidak dikunci apa pun).
        // Diperluas: reset juga overflow #page-content secara eksplisit,
        // dan picu event 'resize' supaya perhitungan tinggi/layout flex
        // yang mungkin sempat "nyangkut" gara-gara tab ini sempat tidak
        // aktif (background) ikut dihitung ulang begitu tab aktif lagi.
        window.addEventListener('focus', function _restoreScrollAfterCetak() {
            document.documentElement.style.overflow = '';
            document.body.style.overflow = '';
            const pageContent = document.getElementById('page-content');
            if (pageContent) {
                pageContent.style.overflow = '';
                pageContent.style.overflowY = '';
            }
            window.dispatchEvent(new Event('resize'));
            window.removeEventListener('focus', _restoreScrollAfterCetak);
        }, { once: true });
    },

    // PENAMBAHAN (2026-09-09): pecah isi tbody #attendance-reports-body
    // (yang formatnya: 1 baris header per-karyawan [class
    // "employee-group-header", colspan 9, berisi avatar+nama+departemen+
    // badge statistik] -> 1 baris label kolom [Tanggal/Shift/Masuk/dst] ->
    // sekian baris data, berulang per karyawan) jadi blok flex per
    // karyawan: panel kiri (avatar+nama+departemen saja) + kanan (baris
    // badge Hadir/dst DI ATAS tabel Tanggal/Shift/dst). TIDAK mengubah cara
    // data itu sendiri dihitung/dirender oleh renderAttendanceReports() -
    // cuma dipakai .cloneNode(true), jadi tabel ASLI yang tampil di layar
    // admin tidak tersentuh sama sekali - transformasi ini murni untuk
    // teks HTML yang dikirim ke jendela cetak.
    _buildAttendancePrintHtml(table) {
        const clone = table.cloneNode(true);
        const rows = Array.from(clone.querySelectorAll('tbody > tr'));
        if (rows.length === 0) return clone.outerHTML;

        let html = '';
        let i = 0;
        while (i < rows.length) {
            const headerRow = rows[i];
            if (!headerRow.classList.contains('employee-group-header')) {
                // Baris di luar pola grup per-karyawan (mis. "Tidak ada data
                // karyawan") - tampilkan apa adanya, jangan diutak-atik.
                html += `<table><tbody>${headerRow.outerHTML}</tbody></table>`;
                i++;
                continue;
            }

            // Panel kiri = avatar+nama+departemen SAJA (disalin PERSIS
            // seperti aslinya). Badge Hadir/Terlambat/Hadir Terlambat/Total
            // TIDAK ikut ke panel kiri lagi (sebelumnya di sini, jadi
            // sempit & menumpuk) - sekarang dipindah jadi 1 baris DI ATAS
            // tabel Tanggal/dst di sebelah kanan, biar lega & tidak
            // menumpuk. Isi masing-masing (nama & badge) tetap disalin apa
            // adanya dari baris header asli, cuma posisinya yang ditata
            // ulang - baris aslinya di layar admin tidak tersentuh. Panel
            // kiri ini juga di-stretch supaya tingginya menyamai tabel di
            // sebelahnya (align-items:stretch di container luar), lalu
            // avatar+nama-nya diletakkan di TENGAH panel (horizontal &
            // vertikal) - sebelumnya nempel di pojok kiri-atas.
            const headerCell = headerRow.querySelector('td');
            const outerFlex = headerCell ? headerCell.querySelector(':scope > div') : null;
            let nameBlockHtml = '';
            let badgesBlockHtml = '';
            if (outerFlex && outerFlex.children.length >= 2) {
                const nameDiv = outerFlex.children[0];
                const badgesDiv = outerFlex.children[1];
                badgesDiv.style.flexWrap = 'wrap';
                badgesDiv.style.marginBottom = '10px';

                // PENAMBAHAN (2026-09-09): baris detail (Unit Wilayah —
                // Bagian — Jabatan — Jenis Jadwal) aslinya 1 baris panjang
                // dipisah " — ", susah dibaca di panel sempit - dipecah jadi
                // 3 baris terpisah: (1) Unit Wilayah - Bagian, (2) Jabatan,
                // (3) Jenis Jadwal. Isi tiap bagian tetap disalin apa adanya
                // dari teks aslinya (cuma dipecah ulang penempatan barisnya),
                // gaya (warna/ukuran font) mengikuti gaya baris aslinya.
                const textWrap = nameDiv.children[1];
                const detailDiv = textWrap ? textWrap.children[1] : null;
                if (detailDiv) {
                    const parts = detailDiv.textContent.split('—').map(s => s.trim());
                    const [dept, bagian, position, shift] = parts;
                    const detailStyle = detailDiv.getAttribute('style') || '';
                    detailDiv.innerHTML = `
                        <div style="${detailStyle}">${[dept, bagian].filter(Boolean).join(' - ') || '-'}</div>
                        <div style="${detailStyle}">${position || '-'}</div>
                        <div style="${detailStyle}">${shift || '-'}</div>
                    `;
                }

                nameBlockHtml = nameDiv.outerHTML;
                badgesBlockHtml = badgesDiv.outerHTML;
            } else if (headerCell) {
                // Fallback kalau strukturnya di luar dugaan - tampilkan apa
                // adanya di panel kiri saja supaya tidak sampai hilang.
                nameBlockHtml = headerCell.innerHTML;
            }

            const colHeaderRow = rows[i + 1] || null;
            let j = i + 2;
            const dataRows = [];
            while (j < rows.length && !rows[j].classList.contains('employee-group-header')) {
                dataRows.push(rows[j]);
                j++;
            }

            html += `
                <div style="display:flex; gap:14px; align-items:stretch; margin-bottom:18px;">
                    <div style="flex:0 0 220px; max-width:220px; background:#f8f9fa; border:1px solid #d1d5db; border-radius:8px; padding:12px; display:flex; align-items:center; justify-content:center; text-align:center;">
                        ${nameBlockHtml}
                    </div>
                    <div style="flex:1; min-width:0;">
                        ${badgesBlockHtml}
                        <table>
                            <tbody>
                                ${colHeaderRow ? colHeaderRow.outerHTML : ''}
                                ${dataRows.map(r => r.outerHTML).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            `;
            i = j;
        }
        return html;
    },

    // [TAMBAHAN 2026-09-10] Tabel rekap bulanan PER KARYAWAN untuk halaman
    // cetak "Rekap Absensi Karyawan" - formatnya meniru rekap Excel manual
    // admin (kolom: NO/NAMA/JABATAN/HADIR/HADIR TERLAMBAT/TANPA KABAR (Kali)/
    // TERLAMBAT (Kali)/KENDALI (Kali)/SAKIT (Hari)/IZIN (Hari)/Hari Cuti/
    // Keterangan Cuti - kolom HADIR & HADIR TERLAMBAT ditambahkan atas
    // permintaan admin, tidak ada di rekap Excel aslinya), menggantikan
    // tabel detail harian yang dipakai sebelumnya.
    //
    // Cakupan karyawan & periode DISAMAKAN dengan filter yang sedang aktif
    // di layar (Nama/Bagian/Bulan/Dari-Sampai Tanggal - this.filters.attendance),
    // sama seperti _buildAttendanceSummaryHtml() di bawah.
    //
    // TERLAMBAT/KENDALI/SAKIT/IZIN/Hari Cuti dihitung PER KARYAWAN dengan
    // rumus yang SAMA PERSIS dengan versi agregat di
    // _buildAttendanceSummaryHtml() (cuma tidak dijumlah lintas karyawan
    // lagi) - lihat komentar lengkap definisi tiap kategori di sana.
    //
    // "TANPA KABAR" SENGAJA dikosongkan (bukan 0) untuk tiap karyawan -
    // sama seperti alasan di _buildAttendanceSummaryHtml(): sistem ini
    // cuma mencatat kejadian ABSEN NYATA (hadir/terlambat/izin/cuti),
    // bukan "sama sekali tidak ada aktivitas", dan pola jadwal kerja
    // beda-beda per unit (Reguler Senin-Jumat vs Operator 24 Jam dst) -
    // jadi tidak bisa dihitung otomatis dengan aman. Kolomnya tetap
    // ditampilkan (kosong) supaya admin bisa isi manual dengan pulpen di
    // atas kertas hasil cetak, sama seperti sebelumnya - hanya saja
    // sekarang PER KARYAWAN (kolom kosong di tiap baris), bukan lagi 1
    // angka gabungan yang diisi lewat input sebelum cetak.
    // [REFACTOR 2026-09-10] Data mentah tabel rekap bulanan PER KARYAWAN
    // dipisah dari HTML-nya (_buildAttendanceRekapBulananHtml() di bawah
    // sekarang cuma me-render array ini) supaya bisa dipakai ULANG oleh
    // export Excel (exportToExcel()) - angkanya WAJIB identik dengan versi
    // cetak, jadi sumber datanya harus satu, bukan dihitung ulang terpisah
    // dan berisiko beda rumus. Tidak ada perubahan perilaku HTML sama
    // sekali - murni pemindahan logika hitungnya ke fungsi sendiri.
    // [REFACTOR] Dipisah dari _buildAttendanceRekapBulananData() supaya bisa
    // dipanggil BERULANG per kelompok Unit Wilayah (lihat pemanggil di bawah)
    // TANPA menduplikasi logika hitungnya - rumus di dalam PERSIS SAMA,
    // cuma sekarang menerima daftar karyawan & tanggal dari pemanggil
    // (bukan langsung pakai variabel di scope luar seperti sebelumnya).
    // [TAMBAHAN] Khusus jadwal TRD: sesi Istirahat & Kembali TIDAK ikut dihitung di rekap CETAK dan
    // EXPORT (hanya Masuk & Pulang). Tampilan tabel Rekap Absensi di layar tidak berubah.
    _rekapAbaikanIstirahat(emp) {
        return String((emp && emp.shift) || '').trim().toUpperCase() === 'TRD';
    },
    _rekapSesiFields(emp) {
        return this._rekapAbaikanIstirahat(emp) ? ['clockIn', 'clockOut'] : ['clockIn', 'breakStart', 'breakEnd', 'clockOut'];
    },

    _computeAttendanceRekapRows(employeesSubset, dateInRange, month, dateFrom, dateTo) {
        return employeesSubset.map((emp, idx) => {
            let attRows = (this.rawAttendance || []).filter(r => String(r.userId) === String(emp.id));
            attRows = this._applyAttendanceDateFilters(attRows, month, dateFrom, dateTo);
            // (26 September 2026) + Istirahat/Kembali berlabel "Terlambat" - lihat
            // countBreakSessionsVeryLate() di session-status.js (sama dgn badge).
            // [PERBAIKAN 2026-12-21] hitung dari LABEL sesi (sama dgn badge di layar) - lihat hitungTerlambatSesi() di session-status.js
            const terlambat = (typeof hitungTerlambatSesi === 'function' ? hitungTerlambatSesi(this.shiftTypesConfigFull, attRows, this._rekapAbaikanIstirahat(emp)) : null) ?? (attRows.filter(r => ['terlambat', 'late'].includes(String(r.status || '').toLowerCase())).length
                + ((typeof countBreakSessionsVeryLate === 'function' && !this._rekapAbaikanIstirahat(emp)) ? countBreakSessionsVeryLate(this.shiftTypesConfigFull, attRows) : 0));

            const hadirDasar = attRows.filter(r => ['hadir', 'ontime', 'terlambat', 'late', 'izin', 'cuti'].includes(String(r.status || '').toLowerCase())).length;
            // [TAMBAHAN] Sesi yang ditandai literal "Hadir (Kendala Teknis)"
            // (sanggahan disetujui - lihat SANGGAHAN_ATTENDANCE_VALUE di
            // Sanggahanabsensi.gs) atau "SPK" (Surat Perintah Kerja disetujui
            // - lihat Spk.gs) dihitung sebagai Hadir juga, per KEJADIAN sesi
            // - sama pola dengan tanpaKabar di bawah.
            const hadirKendalaSpk = attRows.reduce((count, r) => {
                // Per HARI (bukan per sesi), dan hanya kalau harinya belum terhitung lewat status (hadirDasar).
                const sudahTerhitungHadir = ['hadir', 'ontime', 'terlambat', 'late', 'izin', 'cuti'].includes(String(r.status || '').toLowerCase());
                const adaSesiHadirKhusus = this._rekapSesiFields(emp)
                    .some(field => r[field] === 'Hadir (Kendala Teknis)' || r[field] === 'SPK');
                return count + (adaSesiHadirKhusus && !sudahTerhitungHadir ? 1 : 0);
            }, 0);
            const hadir = hadirDasar + hadirKendalaSpk;
            let hadirTerlambat = 0;
            if (this.shiftTypesConfigFull) {
                attRows.forEach(r => {
                    const statusLower = String(r.status || '').toLowerCase();
                    if (!isAttendanceRowCountable(statusLower)) return;
                    this._rekapSesiFields(emp).forEach(field => {
                        if (!r[field]) return;
                        const lbl = getSessionAttendanceLabel(this.shiftTypesConfigFull, r.shift, r.date, field, r[field]);
                        if (lbl && lbl.text === 'Hadir Terlambat') hadirTerlambat++;
                    });
                });
            }

            // [TAMBAHAN 2026-09-10, permintaan admin] "Tanpa Kabar" sekarang
            // dihitung PER SESI dari keterangan "Tidak Hadir" yang otomatis
            // ditulis backend ke field sesi yang kosong saat baris kemarin
            // ditutup paksa (lihat _autoCloseStaleOvernightRowIfShiftReopened()
            // & _autoCloseStaleRosterSessionRow() di Attendance.gs - field
            // sesi terkait DIISI LITERAL teks "Tidak Hadir", bukan jam).
            // Dihitung per KEJADIAN sesi (persis pola hadirTerlambat di
            // atas) - misalnya breakStart DAN breakEnd sama-sama "Tidak
            // Hadir" di hari yang sama = 2, bukan 1 per hari. clockIn ikut
            // dicek juga untuk jaga-jaga walau backend saat ini tidak
            // pernah menulis "Tidak Hadir" ke clockIn.
            const tanpaKabar = attRows.reduce((count, r) => {
                return count + this._rekapSesiFields(emp)
                    .filter(field => r[field] === 'Tidak Hadir').length;
            }, 0);

            let kendali = 0, sakit = 0, izinHarian = 0;
            (this.rawIzin || []).forEach(i => {
                if (i.status !== 'approved') return;
                if (String(i.userId) !== String(emp.id)) return;
                if (!dateInRange(i.date)) return;
                const hari = parseInt(i.duration) || 1;
                if (i.type === 'keluar_kantor') kendali += hari;
                else if (i.type === 'sick') sakit += hari;
                else if (i.type === 'izin_harian') izinHarian += hari;
            });

            let cuti = 0;
            const keteranganCutiSet = new Set();
            (this.rawLeaves || []).forEach(l => {
                if (l.status !== 'approved') return;
                if (String(l.userId) !== String(emp.id)) return;
                if (!dateInRange(l.startDate)) return;
                cuti += parseInt(l.duration) || 1;
                if (l.typeLabel) keteranganCutiSet.add(l.typeLabel);
            });
            const keteranganCuti = Array.from(keteranganCutiSet).join(', ');

            return {
                no: idx + 1,
                nama: emp.name || '-',
                jabatan: emp.position || emp.jabatan || '-',
                hadir, hadirTerlambat,
                tanpaKabar,
                terlambat, kendali, sakit, izinHarian, cuti, keteranganCuti
            };
        });
    },

    _buildAttendanceRekapBulananData() {
        const { month, name, bagian, jadwal, unitWilayah, dateFrom, dateTo } = this.filters.attendance;

        let employees = [...(this.rawEmployees || [])];
        if (bagian) employees = employees.filter(e => e.bagian === bagian);
        if (jadwal) employees = employees.filter(e => e.shift === jadwal);
        if (unitWilayah) employees = employees.filter(e => e.unitWilayah === unitWilayah);
        if (name) employees = employees.filter(e => String(e.name || '').toLowerCase().includes(name.toLowerCase()));
        employees.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

        const dateInRange = (dateStr) => {
            if (!dateStr) return false;
            if (month && !dateStr.startsWith(month)) return false;
            if (dateFrom && dateStr < dateFrom) return false;
            if (dateTo && dateStr > dateTo) return false;
            return true;
        };

        const rows = this._computeAttendanceRekapRows(employees, dateInRange, month, dateFrom, dateTo);

        const BULAN_NAMA = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        let periodeLabel;
        if (month) {
            const [y, m] = month.split('-');
            periodeLabel = `BULAN ${(BULAN_NAMA[parseInt(m, 10) - 1] || m).toUpperCase()} ${y}`;
        } else if (dateFrom || dateTo) {
            const fromLabel = dateFrom ? dateTime.formatDate(dateFrom, 'dmy') : '...';
            const toLabel = dateTo ? dateTime.formatDate(dateTo, 'dmy') : '...';
            periodeLabel = `PERIODE ${fromLabel} - ${toLabel}`;
        } else {
            periodeLabel = 'SELURUH DATA';
        }

        // [TAMBAHAN] Judul laporan cetak ikut menyebutkan filter pengelompokan
        // yang sedang aktif (Bagian/Unit Wilayah/Jenis Jadwal) - mis. filter
        // Unit Wilayah "SATPAM" aktif -> "LAPORAN DAFTAR REKAP ABSEN PEGAWAI
        // SATPAM". Filter "Nama Karyawan" (teks bebas, bisa cocok banyak
        // kemungkinan) SENGAJA tidak disertakan di judul.
        const judulParts = [];
        if (bagian) judulParts.push(bagian);
        if (unitWilayah) judulParts.push(unitWilayah);
        if (jadwal) judulParts.push(JENIS_JADWAL_LABELS[jadwal] || jadwal);
        const judulLaporan = 'LAPORAN DAFTAR REKAP ABSEN PEGAWAI' + (judulParts.length ? ' ' + judulParts.join(' - ').toUpperCase() : '');

        // [TAMBAHAN] Kalau KETIGA filter pengelompokan (Bagian, Unit Wilayah,
        // Jenis Jadwal) masih "Semua" sekaligus - permintaan spesifik: pecah
        // jadi beberapa tabel terpisah per Unit Wilayah, masing-masing
        // dengan judulnya sendiri ("...PEGAWAI BNA AMUNTAI", lalu di bawahnya
        // "...PEGAWAI SATPAM", dst - lihat _buildAttendanceRekapBulananHtml()
        // di bawah yang me-render `groups` ini satu tabel per elemen). Kalau
        // SALAH SATU dari ketiga filter itu sudah dipilih spesifik, cukup 1
        // tabel gabungan seperti biasa (perilaku lama, tidak berubah).
        let groups;
        if (!bagian && !unitWilayah && !jadwal) {
            const unitNames = [...new Set(employees.map(e => e.unitWilayah).filter(u => u && u.trim()))].sort();
            const hasNoUnit = employees.some(e => !e.unitWilayah || !e.unitWilayah.trim());
            if (hasNoUnit) unitNames.push(''); // grup "Tanpa Unit Wilayah" ditaruh paling akhir
            groups = unitNames.map(u => {
                const groupEmployees = employees.filter(e => (e.unitWilayah || '') === u);
                return {
                    unitWilayah: u,
                    judulLaporan: 'LAPORAN DAFTAR REKAP ABSEN PEGAWAI ' + (u || 'TANPA UNIT WILAYAH').toUpperCase(),
                    rows: this._computeAttendanceRekapRows(groupEmployees, dateInRange, month, dateFrom, dateTo)
                };
            });
        } else {
            groups = [{ unitWilayah, judulLaporan, rows }];
        }

        return { periodeLabel, judulLaporan, rows, groups };
    },

    _buildAttendanceRekapBulananHtml() {
        const { periodeLabel, groups } = this._buildAttendanceRekapBulananData();

        const tableHeaderRowHtml = `
                    <tr>
                        <th style="width:36px;">NO</th>
                        <th>NAMA</th>
                        <th>JABATAN</th>
                        <th>HADIR</th>
                        <th>HADIR<br>TERLAMBAT</th>
                        <th>TANPA KABAR<br>(Kali)</th>
                        <th>TERLAMBAT<br>(Kali)</th>
                        <th>KELUAR KANTOR<br>(Kali)</th>
                        <th>SAKIT<br>(Hari)</th>
                        <th>IZIN<br>(Hari)</th>
                        <th>Hari Cuti</th>
                        <th>Keterangan Cuti</th>
                    </tr>`;

        // [TAMBAHAN] Satu <table> per grup (lihat `groups` di
        // _buildAttendanceRekapBulananData()) - kalau Bagian/Unit Wilayah/
        // Jenis Jadwal semua "Semua", ini menghasilkan BEBERAPA tabel
        // tersusun ke bawah, 1 per Unit Wilayah, masing-masing judulnya
        // sendiri. Kalau salah satu filter itu sudah dipilih spesifik,
        // `groups` cuma berisi 1 elemen - hasilnya 1 tabel seperti
        // sebelumnya, tidak berubah.
        return groups.map((group, gi) => {
            const rowsHtml = group.rows.map(r => `
                <tr>
                    <td style="text-align:center;">${r.no}</td>
                    <td>${r.nama}</td>
                    <td>${r.jabatan}</td>
                    <td style="text-align:center;">${r.hadir || ''}</td>
                    <td style="text-align:center;">${r.hadirTerlambat || ''}</td>
                    <td style="text-align:center;">${r.tanpaKabar || ''}</td>
                    <td style="text-align:center;">${r.terlambat || ''}</td>
                    <td style="text-align:center;">${r.kendali || ''}</td>
                    <td style="text-align:center;">${r.sakit || ''}</td>
                    <td style="text-align:center;">${r.izinHarian || ''}</td>
                    <td style="text-align:center;">${r.cuti || ''}</td>
                    <td>${r.keteranganCuti}</td>
                </tr>`).join('');

            return `
            <table${gi > 0 ? ' style="margin-top:28px;"' : ''}>
                <thead>
                    <tr><th colspan="12" style="text-align:center;color:#000;background:#fff;border-bottom:none;">${group.judulLaporan}</th></tr>
                    <tr><th colspan="12" style="text-align:center;color:#000;background:#fff;border-top:none;">${periodeLabel}</th></tr>
                    ${tableHeaderRowHtml}
                </thead>
                <tbody>
                    ${rowsHtml || '<tr><td colspan="12" style="text-align:center;">Tidak ada data karyawan</td></tr>'}
                </tbody>
            </table>
        `;
        }).join('');
    },


    // ditaruh di paling bawah halaman cetak Rekap Absensi - meniru rekap
    // manual Excel admin (kolom: Tanpa Kabar/Terlambat/Kendali/Sakit/
    // Izin/cuti/Total). "Kendali" = Izin Keluar Kantor (istilah admin
    // sendiri, lihat instruksi).
    //
    // Cakupan karyawan & periode di sini DISAMAKAN dengan filter yang
    // sedang aktif di layar (Nama/Bagian/Bulan/Dari-Sampai Tanggal - lihat
    // this.filters.attendance) supaya angkanya benar-benar mencerminkan
    // apa yang sedang dicetak, bukan seluruh data perusahaan.
    //
    // Terlambat dihitung PERSIS memakai rumus yang sama dengan
    // renderAttendanceReports() di atas (di-copy, BUKAN memanggil ulang
    // fungsi itu supaya tampilan layar tidak tersentuh sama sekali) -
    // lihat komentar aslinya di sana untuk detail definisi kategori ini.
    // Kendali/Sakit/Izin dihitung dari this.rawIzin (field `type`:
    // 'keluar_kantor'/'sick'/'izin_harian'), cuti dari this.rawLeaves -
    // keduanya dijumlah per HARI (field `duration`, fallback 1 hari)
    // supaya sebanding dengan leaveDays di this.attendanceData/loadData().
    //
    // [PERBAIKAN 2026-09-10, permintaan admin] "Tanpa Kabar" SEBELUMNYA
    // sengaja dikosongkan (diisi manual pakai pulpen di kertas) karena
    // belum ada cara pasti menghitung mangkir. Sekarang ada keterangan
    // "Tidak Hadir" yang ditulis backend per sesi (lihat catatan lengkap
    // di _buildAttendanceRekapBulananData() di atas), jadi dihitung
    // otomatis dari situ - jumlah semua kejadian "Tidak Hadir" per sesi,
    // seluruh karyawan yang lolos filter.
    // [REFACTOR 2026-09-10] Sama seperti _buildAttendanceRekapBulananData()
    // di atas - data mentah box ringkasan dipisah dari HTML-nya supaya
    // export Excel bisa memakai angka yang SAMA PERSIS dengan versi cetak.
    _buildAttendanceSummaryData() {
        const { month, name, bagian, jadwal, unitWilayah, dateFrom, dateTo } = this.filters.attendance;

        let employees = [...(this.rawEmployees || [])];
        if (bagian) employees = employees.filter(e => e.bagian === bagian);
        if (jadwal) employees = employees.filter(e => e.shift === jadwal);
        if (unitWilayah) employees = employees.filter(e => e.unitWilayah === unitWilayah);
        if (name) employees = employees.filter(e => String(e.name || '').toLowerCase().includes(name.toLowerCase()));
        const employeeIds = new Set(employees.map(e => String(e.id)));

        const dateInRange = (dateStr) => {
            if (!dateStr) return false;
            if (month && !dateStr.startsWith(month)) return false;
            if (dateFrom && dateStr < dateFrom) return false;
            if (dateTo && dateStr > dateTo) return false;
            return true;
        };

        let terlambat = 0, tanpaKabar = 0;
        employees.forEach(emp => {
            let rows = (this.rawAttendance || []).filter(r => String(r.userId) === String(emp.id));
            if (typeof PotonganAbsensi !== 'undefined') rows = PotonganAbsensi.tandaiPulangTRD(rows);
            rows = this._applyAttendanceDateFilters(rows, month, dateFrom, dateTo);
            // (26 September 2026) + Istirahat/Kembali berlabel "Terlambat" - lihat
            // countBreakSessionsVeryLate() di session-status.js (sama dgn badge).
            // [PERBAIKAN 2026-12-21] hitung dari LABEL sesi (sama dgn badge di layar) - lihat hitungTerlambatSesi() di session-status.js
            terlambat += (typeof hitungTerlambatSesi === 'function' ? hitungTerlambatSesi(this.shiftTypesConfigFull, rows, this._rekapAbaikanIstirahat(emp)) : null) ?? (rows.filter(r => ['terlambat', 'late'].includes(String(r.status || '').toLowerCase())).length
                + ((typeof countBreakSessionsVeryLate === 'function' && !this._rekapAbaikanIstirahat(emp)) ? countBreakSessionsVeryLate(this.shiftTypesConfigFull, rows) : 0));
            tanpaKabar += rows.reduce((count, r) => {
                return count + this._rekapSesiFields(emp)
                    .filter(field => r[field] === 'Tidak Hadir').length;
            }, 0);
        });

        let kendali = 0, sakit = 0, izinHarian = 0;
        (this.rawIzin || []).forEach(i => {
            if (i.status !== 'approved') return;
            if (!employeeIds.has(String(i.userId))) return;
            if (!dateInRange(i.date)) return;
            const hari = parseInt(i.duration) || 1;
            if (i.type === 'keluar_kantor') kendali += hari;
            else if (i.type === 'sick') sakit += hari;
            else if (i.type === 'izin_harian') izinHarian += hari;
        });

        let cuti = 0;
        (this.rawLeaves || []).forEach(l => {
            if (l.status !== 'approved') return;
            if (!employeeIds.has(String(l.userId))) return;
            if (!dateInRange(l.startDate)) return;
            cuti += parseInt(l.duration) || 1;
        });

        const total = tanpaKabar + terlambat + kendali + sakit + izinHarian + cuti;

        const BULAN_NAMA = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        let periodeLabel;
        if (month) {
            const [y, m] = month.split('-');
            periodeLabel = `Bulan ${BULAN_NAMA[parseInt(m, 10) - 1] || m} ${y}`;
        } else if (dateFrom || dateTo) {
            const fromLabel = dateFrom ? dateTime.formatDate(dateFrom, 'dmy') : '...';
            const toLabel = dateTo ? dateTime.formatDate(dateTo, 'dmy') : '...';
            periodeLabel = `Periode ${fromLabel} - ${toLabel}`;
        } else {
            periodeLabel = 'Seluruh Data';
        }

        return { periodeLabel, tanpaKabar, terlambat, kendali, sakit, izinHarian, cuti, total };
    },

    _buildAttendanceSummaryHtml() {
        const { periodeLabel, tanpaKabar, terlambat, kendali, sakit, izinHarian, cuti, total } = this._buildAttendanceSummaryData();

        return `
            <div style="margin-top:24px;">
                <table style="width:340px;">
                    <tbody>
                        <tr><th colspan="2" style="text-align:center;">Absen Karyawan ${periodeLabel}</th></tr>
                        <tr><td>Tanpa Kabar</td><td>${tanpaKabar || ''}</td></tr>
                        <tr><td>Terlambat</td><td>${terlambat}</td></tr>
                        <tr><td>Kendali</td><td>${kendali}</td></tr>
                        <tr><td>Sakit</td><td>${sakit}</td></tr>
                        <tr><td>Izin</td><td>${izinHarian}</td></tr>
                        <tr><td>cuti</td><td>${cuti}</td></tr>
                        <tr><td><strong>Total</strong></td><td><strong>${total}</strong></td></tr>
                    </tbody>
                </table>
            </div>
        `;
    },

    viewJurnalDetail(name, date) {
        const jurnal = this.jurnalData.find(j => j.name === name && j.date === date);
        if (!jurnal) { toast.error('Data jurnal tidak ditemukan'); return; }
        const photoHtml = jurnal.photo
            ? `<div class="detail-photo-section"><label>Foto Lampiran:</label><img src="${jurnal.photo}" alt="Foto jurnal" class="jurnal-photo-preview" onclick="window.open('${jurnal.photo}', '_blank')"></div>`
            : '<div class="detail-photo-section"><label>Foto Lampiran:</label><p class="no-photo">Tidak ada foto</p></div>';
        const content = `
            <div class="jurnal-detail-content">
                <div class="detail-row"><label>Nama:</label><p>${jurnal.name}</p></div>
                <div class="detail-row"><label>Departemen:</label><p>${jurnal.department}</p></div>
                <div class="detail-row"><label>Tanggal:</label><p>${dateTime.formatDate(new Date(jurnal.date), 'long')}</p></div>
                <div class="detail-section"><label>Tugas:</label><p>${jurnal.tasks.replace(/\n/g, '<br>')}</p></div>
                <div class="detail-section"><label>Pencapaian:</label><p>${jurnal.achievements.replace(/\n/g, '<br>')}</p></div>
                <div class="detail-section"><label>Kendala:</label><p>${jurnal.obstacles.replace(/\n/g, '<br>')}</p></div>
                <div class="detail-section"><label>Rencana:</label><p>${jurnal.plan.replace(/\n/g, '<br>')}</p></div>
                ${photoHtml}
            </div>`;
        modal.show('Detail Jurnal', content, [{ label: 'Tutup', class: 'btn-secondary', onClick: () => modal.close() }]);
    },

    viewPhoto(photoUrl) {
        if (!photoUrl) return;
        const content = `<div class="photo-viewer-modal"><img src="${photoUrl}" alt="Foto" class="full-photo"></div>`;
        modal.show('Foto Lampiran', content, [
            { label: 'Tutup', class: 'btn-secondary', onClick: () => modal.close() },
            { label: 'Buka di Tab Baru', class: 'btn-primary', onClick: () => window.open(photoUrl, '_blank') }
        ]);
    },

    viewLeaveDetail(kind, id) {
        const row = this.leaveData.find(r => r.kind === kind && String(r.id) === String(id));
        if (!row) { toast.error('Data tidak ditemukan'); return; }

        const isKeluarKantor = row.kind === 'izin' && row.rawType === 'keluar_kantor';

        const infoRow = (icon, label, value) => `
            <div style="display:flex;align-items:flex-start;gap:12px;padding:10px 0;border-bottom:1px solid var(--border-color);">
                <div style="width:32px;height:32px;border-radius:8px;background:rgba(245,158,11,0.12);color:var(--color-primary);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                    <i class="fas ${icon}"></i>
                </div>
                <div style="flex:1;">
                    <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.02em;">${label}</div>
                    <div style="font-size:0.9rem;font-weight:600;color:var(--text-primary);margin-top:2px;">${value}</div>
                </div>
            </div>`;

        const jamHtml = isKeluarKantor ? `
            <div style="display:flex;gap:12px;margin:14px 0;">
                <div style="flex:1;background:var(--color-gray-50);border-radius:10px;padding:12px;text-align:center;">
                    <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;">Jam Keluar</div>
                    <div style="font-size:1.1rem;font-weight:700;color:var(--color-primary);margin-top:4px;">${row.jamKeluar || '-'}</div>
                </div>
                <div style="flex:1;background:var(--color-gray-50);border-radius:10px;padding:12px;text-align:center;">
                    <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;">Jam Masuk</div>
                    <div style="font-size:1.1rem;font-weight:700;color:var(--color-primary);margin-top:4px;">${row.jamMasuk || '-'}</div>
                </div>
                <div style="flex:1;background:var(--color-gray-50);border-radius:10px;padding:12px;text-align:center;">
                    <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;">Durasi</div>
                    <div style="font-size:1.1rem;font-weight:700;color:var(--color-primary);margin-top:4px;">${row.duration}</div>
                </div>
            </div>` : '';

        const attachmentHtml = (row.kind === 'izin' || row.kind === 'leave')
            ? (row.fileUrl
                ? `<a href="${row.fileUrl}" target="_blank" style="display:flex;align-items:center;gap:8px;background:rgba(16,185,129,0.1);color:#10B981;border-radius:8px;padding:10px 12px;font-size:0.85rem;font-weight:600;margin-top:12px;text-decoration:none;">
                        <i class="fas fa-file-import"></i> Lihat Surat Lampiran <i class="fas fa-external-link-alt" style="margin-left:auto;font-size:0.75rem;"></i>
                   </a>`
                : row.hasAttachment
                    ? `<div style="display:flex;align-items:center;gap:8px;background:rgba(245,158,11,0.1);color:#D97706;border-radius:8px;padding:10px 12px;font-size:0.85rem;font-weight:600;margin-top:12px;">
                            <i class="fas fa-paperclip"></i> Lampiran disertakan, namun berkas belum berhasil ter-upload
                       </div>`
                    : `<div style="display:flex;align-items:center;gap:8px;background:var(--color-gray-100);color:var(--text-muted);border-radius:8px;padding:10px 12px;font-size:0.85rem;margin-top:12px;">
                            <i class="fas fa-paperclip"></i> Tidak ada lampiran surat
                       </div>`)
            : '';

        const statusLabels = { 'pending': 'Menunggu', 'asmen_approved': 'Disetujui Asmen', 'manajer_bidang_approved': 'Disetujui Manajer Bidang', 'manajer_approved': 'Disetujui Manajer', 'approved': 'Disetujui', 'rejected': 'Ditolak', 'ditunda': 'Ditunda', 'cancelled': 'Dibatalkan' };
        const statusColors = { 'pending': '#F59E0B', 'manager_approved': '#3B82F6', 'approved': '#10B981', 'rejected': '#EF4444', 'ditunda': '#F59E0B', 'cancelled': '#6B7280' };
        const statusColor = statusColors[row.status] || '#94A3B8';

        const content = `
            <div style="text-align:center;margin-bottom:1.25rem;">
                <div style="width:56px;height:56px;border-radius:50%;background:rgba(245,158,11,0.12);color:var(--color-primary);display:flex;align-items:center;justify-content:center;font-size:1.4rem;margin:0 auto 10px;">
                    <i class="fas ${isKeluarKantor ? 'fa-door-open' : 'fa-file-alt'}"></i>
                </div>
                <h3 style="font-size:1.05rem;margin-bottom:4px;">${row.type}</h3>
                <span style="background:${statusColor}20;color:${statusColor};padding:4px 14px;border-radius:20px;font-size:0.78rem;font-weight:700;">${statusLabels[row.status] || row.status}</span>
                ${row.overQuotaNote ? `<div style="margin-top:8px;color:#D97706;font-size:0.8rem;font-weight:600;"><i class="fas fa-exclamation-triangle"></i> ${row.overQuotaNote}</div>` : ''}
            </div>

            ${infoRow('fa-user', 'Nama Karyawan', row.name)}
            ${infoRow('fa-briefcase', 'Jabatan', row.position)}
            ${infoRow('fa-calendar-day', 'Tanggal Izin', row.dates)}
            ${!isKeluarKantor ? infoRow('fa-clock', 'Durasi', row.duration !== '-' ? row.duration + ' hari' : '-') : ''}

            ${jamHtml}

            <div style="margin-top:14px;">
                <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.02em;margin-bottom:6px;">Alasan</div>
                <div style="background:var(--color-gray-50);border-radius:10px;padding:12px 14px;font-size:0.88rem;color:var(--text-primary);line-height:1.5;">${row.reason}</div>
            </div>

            ${row.status === 'cancelled' && row.cancelledNote ? `
            <div style="margin-top:14px;">
                <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.02em;margin-bottom:6px;">Alasan Pembatalan</div>
                <div style="background:rgba(107,114,128,0.1);border-left:3px solid #6B7280;border-radius:10px;padding:12px 14px;font-size:0.88rem;color:var(--text-primary);line-height:1.5;">
                    <i class="fas fa-ban" style="margin-right:6px;color:#6B7280;"></i>${row.cancelledNote}
                </div>
            </div>
            ` : ''}

            ${attachmentHtml}

            ${this._renderApprovalHistory(row)}

            <div style="margin-top:1rem;padding-top:1rem;border-top:1px solid var(--border-color);">
                ${this._renderApprovalActions(row)}
                <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:${this._canActOnStage(row) ? '10px' : '0'};">
                    ${row.kind === 'izin' && (row.rawType === 'keluar_kantor' || row.rawType === 'izin_harian')
                        ? `<button class="btn-secondary" style="font-size:0.85rem;" onclick="adminReports.printIzinLetter('${row.kind}','${row.id}')"><i class="fas fa-print"></i> Cetak Surat</button>`
                        : ''}
                    ${row.kind === 'leave'
                        ? `<button class="btn-secondary" style="font-size:0.85rem;" onclick="adminReports.printCutiLetter('${row.id}')"><i class="fas fa-print"></i> Cetak Surat</button>`
                        : ''}
                    <button class="btn-secondary" style="font-size:0.85rem;" onclick="document.getElementById('modal-detail-leave').style.display='none'">Tutup</button>
                </div>
            </div>
        `;

        document.getElementById('detail-leave-content').innerHTML = content;
        document.getElementById('modal-detail-leave').style.display = 'flex';
    },

    // Cetak surat langsung dari modal detail admin. Karena yang login
    // di sini adalah admin (bukan si pemohon izin), data karyawan &
    // izin diteruskan manual ke printLetters lewat parameter override.
    printIzinLetter(kind, id) {
        const row = this.leaveData.find(r => r.kind === kind && String(r.id) === String(id));
        if (!row) { toast.error('Data tidak ditemukan'); return; }

        const empRaw = (this.rawEmployees || []).find(e => String(e.id) === String(row.userId)) || {};
        const emp = {
            name:        empRaw.name || empRaw.nama || row.name,
            nik:         empRaw.nik || '',
            jabatan:     empRaw.jabatan || row.position,
            pangkat:     empRaw.pangkat || '',
            golongan:    empRaw.golongan || '',
            unitKerja:   empRaw.unitKerja || row.department,
            unitWilayah: empRaw.unitWilayah || '',
            bagian:      empRaw.bagian || row.bagian || '',
            role:        empRaw.role || ''
        };
        const izinOverride = {
            date:         row.startDate || row.dates,
            dateEnd:      row.dateEnd || '',
            jamKeluar:    row.jamKeluar,
            jamMasuk:     row.jamMasuk,
            reason:       row.reason,
            duration:     row.duration,
            asmenName:    row.asmenName    || '',
            asmenNik:     row.asmenNik     || '',
            managerName:  row.managerName  || '',
            managerNik:   row.managerNik   || '',
            managerNote:  row.managerNote  || '',
            hrManagerName: row.hrManagerName || '',
            hrManagerNik:  row.hrManagerNik  || '',
            hrManagerNote: row.hrManagerNote || '',
            hrManagerApprovedAt: row.hrManagerApprovedAt || '',
            directorNote: row.directorNote || '',
            // [TAMBAHAN] Paraf approver (opsional) untuk cetak surat.
            asmenParaf: row.asmenParaf || '', asmenParafDate: row.asmenParafDate || '',
            managerParaf: row.managerParaf || '', managerParafDate: row.managerParafDate || '',
            hrManagerParaf: row.hrManagerParaf || '', hrManagerParafDate: row.hrManagerParafDate || '',
            directorParaf: row.directorParaf || '', directorParafDate: row.directorParafDate || '',
            applicantParaf: row.applicantParaf || '', applicantParafDate: row.applicantParafDate || ''
        };

        if (row.rawType === 'keluar_kantor') {
            printLetters.openIzinKeluarKantor(row.id, emp, izinOverride);
        } else {
            printLetters.openIzinPermohonan(row.id, emp, izinOverride);
        }
    },

    // Cetak Formulir Cuti langsung dari modal detail admin. Sama seperti
    // printIzinLetter() di atas — data karyawan & cuti diteruskan manual
    // lewat parameter override karena yang login adalah admin.
    printCutiLetter(id) {
        const row = this.leaveData.find(r => r.kind === 'leave' && String(r.id) === String(id));
        if (!row) { toast.error('Data tidak ditemukan'); return; }

        const leaveRaw = (this.rawLeaves || []).find(l => String(l.id) === String(id)) || {};
        const empRaw = (this.rawEmployees || []).find(e => String(e.id) === String(row.userId)) || {};
        const emp = {
            name:        empRaw.name || empRaw.nama || row.name,
            nik:         empRaw.nik || '',
            jabatan:     empRaw.jabatan || row.position,
            pangkat:     empRaw.pangkat || '',
            golongan:    empRaw.golongan || '',
            unitKerja:   empRaw.unitKerja || row.department,
            unitWilayah: empRaw.unitWilayah || '',
            role:        empRaw.role || ''
        };
        const leaveOverride = {
            type:            leaveRaw.type         || '',
            suratNumber:     leaveRaw.suratNumber  || '',
            reason:          row.reason,
            duration:        row.duration,
            startDate:       leaveRaw.startDate    || row.startDate,
            endDate:         leaveRaw.endDate      || row.startDate,
            address:         leaveRaw.address      || '',
            phone:           leaveRaw.phone        || '',
            appliedAt:       leaveRaw.appliedAt    || '',
            bagian:          leaveRaw.bagian       || empRaw.bagian || '',
            status:          leaveRaw.status       || row.status || '',
            asmenName:       leaveRaw.asmenName    || '',
            asmenNik:        leaveRaw.asmenNik     || '',
            asmenNote:       leaveRaw.asmenNote    || '',
            managerName:     leaveRaw.managerName  || '',
            managerNik:      leaveRaw.managerNik   || '',
            managerNote:     leaveRaw.managerNote  || '',
            hrManagerName:   leaveRaw.hrManagerName|| '',
            hrManagerNik:    leaveRaw.hrManagerNik || '',
            hrManagerNote:   leaveRaw.hrManagerNote|| '',
            directorName:    leaveRaw.directorName || '',
            directorNik:     leaveRaw.directorNik  || '',
            directorNote:    leaveRaw.directorNote || '',
            // [TAMBAHAN] Paraf approver (opsional) untuk cetak surat.
            asmenParaf:      leaveRaw.asmenParaf   || '', asmenParafDate:    leaveRaw.asmenParafDate    || '',
            managerParaf:    leaveRaw.managerParaf || '', managerParafDate:  leaveRaw.managerParafDate  || '',
            hrManagerParaf:  leaveRaw.hrManagerParaf || '', hrManagerParafDate: leaveRaw.hrManagerParafDate || '',
            directorParaf:   leaveRaw.directorParaf || '', directorParafDate: leaveRaw.directorParafDate || '',
            applicantParaf:  leaveRaw.applicantParaf || '', applicantParafDate: leaveRaw.applicantParafDate || '',
            tundaSampai:     leaveRaw.tundaSampai  || ''
        };

        printLetters.openCuti(row.id, emp, leaveOverride);
    }
};

window.initAttendanceReports = () => adminReports.initAttendanceReports();
window.initJurnalReports = () => adminReports.initJurnalReports();
window.initLeaveReports = () => adminReports.initLeaveReports();
window.adminReports = adminReports;

// [TAMBAHAN 2026-12-28] Tombol Tutup/Buka pada filter Rekap Absensi (gaya di css/admin.css, "FILTER REKAP ABSENSI").
// Saat ditutup, kolom filter disembunyikan dan tersisa bilah tipis berisi ringkasan filter aktif; filter tetap menempel.
(function () {
    // Tinggi top bar sebenarnya diukur, bukan ditebak (72px), supaya filter yang menempel (termasuk bilah saat
    // ditutup) selalu berhenti tepat di bawah top bar berapa pun tingginya di layar/zoom pengguna.
    function sinkronTopbar() {
        const tb = document.querySelector('.top-bar');
        if (tb && tb.offsetHeight > 0) document.documentElement.style.setProperty('--taa-topbar-h', tb.offsetHeight + 'px');
    }
    function pantauTopbar() {
        sinkronTopbar();
        window.addEventListener('resize', sinkronTopbar);
        setTimeout(sinkronTopbar, 500);
        setTimeout(sinkronTopbar, 1500);
        const tb = document.querySelector('.top-bar');
        if (tb && window.ResizeObserver) new ResizeObserver(sinkronTopbar).observe(tb);
    }
    function pasang() {
        const card = document.querySelector('#page-attendance-reports .reports-filters-card');
        const fields = card && card.querySelector('.reports-filters');
        if (!card || !fields || card.querySelector('.taa-filter-bar')) return;

        const bar = document.createElement('div');
        bar.className = 'taa-filter-bar';
        bar.innerHTML =
            '<div class="taa-filter-title"><i class="fas fa-sliders-h"></i><span>Filter</span><span class="taa-filter-count" hidden></span></div>' +
            '<div class="taa-filter-summary"></div>' +
            '<button type="button" class="taa-filter-toggle" aria-expanded="true"><span>Tutup</span><i class="fas fa-chevron-up"></i></button>';
        card.insertBefore(bar, card.firstChild);
        if (!fields.id) fields.id = 'attendance-filters-fields';

        const btn = bar.querySelector('.taa-filter-toggle');
        btn.setAttribute('aria-controls', fields.id);
        const ringkasan = bar.querySelector('.taa-filter-summary');
        const hitung = bar.querySelector('.taa-filter-count');

        const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const tgl = (v) => { const p = String(v).split('-'); return p.length === 3 ? `${+p[2]} ${BULAN[+p[1] - 1].substring(0, 3)} ${p[0]}` : v; };
        function isiRingkasan() {
            const item = [];
            const ambil = (id) => document.getElementById(id);
            const nama = ambil('attendance-name-filter');
            if (nama && nama.value.trim()) item.push('Cari: ' + nama.value.trim());
            ['attendance-bagian-filter', 'attendance-unit-filter', 'attendance-jadwal-filter'].forEach(id => {
                const el = ambil(id);
                if (el && el.value) item.push(el.options[el.selectedIndex].text);
            });
            const bln = ambil('attendance-month-filter');
            if (bln && /^\d{4}-\d{2}$/.test(bln.value)) item.push(BULAN[+bln.value.substring(5) - 1] + ' ' + bln.value.substring(0, 4));
            const dari = ambil('attendance-date-from-filter'), sampai = ambil('attendance-date-to-filter');
            if (dari && dari.value) item.push('Dari ' + tgl(dari.value));
            if (sampai && sampai.value) item.push('s.d. ' + tgl(sampai.value));
            ringkasan.textContent = item.length ? item.join(' \u2022 ') : 'Semua data';
            ringkasan.title = ringkasan.textContent;
            hitung.textContent = item.length;
            hitung.hidden = !item.length;
        }
        function atur(tutup) {
            if (tutup) isiRingkasan();
            card.classList.toggle('taa-collapsed', tutup);
            btn.setAttribute('aria-expanded', String(!tutup));
            btn.querySelector('span').textContent = tutup ? 'Buka' : 'Tutup';
        }
        btn.addEventListener('click', () => atur(!card.classList.contains('taa-collapsed')));
        // Ringkasan tetap mengikuti saat filter diubah (mis. lewat tombol lain) selagi bilah ditutup.
        card.addEventListener('input', () => { if (card.classList.contains('taa-collapsed')) isiRingkasan(); });
        card.addEventListener('change', () => { if (card.classList.contains('taa-collapsed')) isiRingkasan(); });
        isiRingkasan();
    }
    const mulai = () => { pantauTopbar(); pasang(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mulai);
    else mulai();
})();

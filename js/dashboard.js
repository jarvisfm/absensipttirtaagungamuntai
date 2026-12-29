/**
 * Portal Karyawan - Dashboard
 * Dashboard functionality and charts
 */

// Tema waktu (pagi/siang/sore-malam) untuk warna bottom bar - sama dengan kelas kartu sapaan di bawah:
// < 11 morning, 11-15 afternoon, >= 15 evening (WITA). Dipasang di <html data-tod>; diperbarui tiap menit.
(function () {
    function setTod() {
        const h = new Date(Date.now() + 8 * 3600 * 1000).getUTCHours();
        const tod = (h >= 11 && h < 15) ? 'afternoon' : (h >= 15 ? 'evening' : 'morning');
        if (document.documentElement.getAttribute('data-tod') !== tod) document.documentElement.setAttribute('data-tod', tod);
    }
    setTod();
    setInterval(setTod, 60000);
})();

const dashboard = {
    attendanceData: [],

    async init() {
        this._statLoadMulai(); // efek loading kartu Statistik Kehadiran sampai datanya siap
        await this.loadData();

        await this.updateWelcomeCard();
        this.updateBirthdayCard();
        this.updateStats();
        this.bindStatsPeriod();
        this.updateSessionInfo();
        this.updateProgressBar();
        this.renderGolonganChart();
        this.renderPendidikanChart();
        this.renderPensiunTable();
        // Pengingat jadwal jaga operator bulan ini belum diatur (khusus pemegang jadwal; tidak ditunggu)
        if (window.jadwalJagaOperator) window.jadwalJagaOperator.renderReminderDashboard();
    },

    async loadData() {
        try {
            const currentUser = auth.getCurrentUser();
            if (currentUser && currentUser.id) {
                // Fetch attendance and global settings concurrently
                const [attResult, settingsRes, leaveRes, izinRes, jurnalRes, empRes] = await Promise.all([
                    api.getAttendance(currentUser.id),
                    api.getSettings(),
                    api.getLeaves(currentUser.id).catch(() => ({ success: false })),
                    api.getIzin(currentUser.id).catch(() => ({ success: false })),
                    // PERBAIKAN PERFORMA: dulu api.getAllJournals() (SELURUH jurnal
                    // SEMUA karyawan se-perusahaan, baca penuh sheet Journals yang
                    // tidak di-cache) padahal baris di bawah cuma pakai jurnal milik
                    // user ini sendiri (lihat filter userId yang lama). Ganti ke
                    // getJournals(userId) yang sudah difilter di server (findRows),
                    // payload jauh lebih kecil & tidak perlu baca seluruh sheet.
                    api.getJournals(currentUser.id).catch(() => ({ success: false })),
                    api.getEmployees().catch(() => ({ success: false }))
                    // OPTIMASI KUOTA FIRESTORE (28 September 2026): pemanggilan
                    // api.getTodayAttendanceAll() DIHAPUS dari sini. Datanya
                    // (semua karyawan, beberapa hari terakhir) hanya dipakai
                    // renderTeamAttendance(), padahal fungsi itu sudah TIDAK
                    // dipanggil dari init() - jadi hasilnya diambil tapi tidak
                    // pernah tampil. Tiap karyawan yang membuka Dashboard (halaman
                    // pertama setelah login, ramai di jam masuk) sebelumnya memicu
                    // ratusan pembacaan Firestore percuma lewat panggilan ini.
                ]);

                this.attendanceData = (attResult && attResult.success) ? attResult.data : [];
                this.myLeaves = (leaveRes && leaveRes.success) ? leaveRes.data : [];
                this.myIzin = (izinRes && izinRes.success) ? izinRes.data : [];
                // Sudah difilter userId-nya di server (getJournals), jadi tidak
                // perlu difilter ulang lagi di sini seperti sebelumnya.
                this.myJurnals = (jurnalRes && jurnalRes.success) ? jurnalRes.data : [];
                this.allEmployees = (empRes && empRes.success) ? empRes.data : [];
                // Sengaja dibiarkan kosong (lihat catatan di atas) - properti ini
                // tetap ada supaya renderTeamAttendance() tidak error kalau
                // suatu saat dipanggil lagi.
                this.allAttendance = [];

                // Sync global schedule shift mapping from Admin to this employee's local instance
                if (settingsRes && settingsRes.success && settingsRes.data) {
                    const globalSettings = settingsRes.data;
                    const loadedSchedules = {};
                    Object.keys(globalSettings).forEach(k => {
                        if (k.startsWith('shift_schedule_')) {
                            const monthKey = k.replace('shift_schedule_', '');
                            try {
                                loadedSchedules[monthKey] = JSON.parse(globalSettings[k]);
                            } catch (e) { }
                        }
                    });
                    if (Object.keys(loadedSchedules).length > 0) {
                        storage.set('shift_schedule', loadedSchedules);
                    }
                }
            }
        } catch (error) {
            console.error('Error loading dashboard data:', error);
            this.attendanceData = [];
            this.myLeaves = [];
            this.myIzin = [];
            this.myJurnals = [];
            this.allEmployees = [];
            this.allAttendance = [];
        }
    },

    // [TAMBAHAN] Hero dashboard khusus karyawan Pensiun (dipanggil juga dari auth saat status baru terbaca).
    _applyPensiunHero() {
        const card = document.querySelector('.welcome-card');
        if (!card) return;
        card.classList.add('pensiun');
        const iconEl = card.querySelector('.welcome-illustration i');
        if (iconEl) iconEl.className = 'fas fa-award';
        const shiftEl = document.getElementById('welcome-shift');
        if (shiftEl) {
            shiftEl.textContent = 'Selamat memasuki masa pensiun! Terima kasih atas dedikasi dan pengabdian Anda untuk PT Tirta Agung Amuntai.';
        }
    },

    async updateWelcomeCard() {
        const welcomeCard = document.querySelector('.welcome-card');
        const greetingEl = document.querySelector('.welcome-content h2');
        const shiftEl = document.getElementById('welcome-shift');
        const iconEl = document.querySelector('.welcome-illustration i');

        if (!welcomeCard || !greetingEl) return;

        const hour = dateTime.getWitaParts().hour;
        let greeting = 'Selamat Pagi';
        let icon = 'fa-sun';
        let className = 'morning';

        if (hour >= 11 && hour < 15) {
            greeting = 'Selamat Siang';
            icon = 'fa-sun';
            className = 'afternoon';
        } else if (hour >= 15 && hour < 18) {
            greeting = 'Selamat Sore';
            icon = 'fa-cloud-sun';
            className = 'evening';
        } else if (hour >= 18) {
            greeting = 'Selamat Malam';
            icon = 'fa-moon';
            className = 'evening';
        }

        const userName = auth.getCurrentUser()?.name || 'User';
        greetingEl.innerHTML = `${greeting}, <span id="welcome-name">${userName}</span>!`;

        if (iconEl) {
            iconEl.className = `fas ${icon}`;
        }

        // Update card class for different gradient
        welcomeCard.className = `welcome-card ${className}`;

        // [TAMBAHAN] Karyawan berstatus PENSIUN: tampilan hero dibedakan + ucapan selamat purna tugas.
        if (auth.isPensiun && auth.isPensiun()) {
            this._applyPensiunHero();
            return;
        }

        // Info Shift: SEKARANG diambil dari checkAttendanceAccess() di backend
        // (sumber yang sama dipakai halaman Absensi) - bukan lagi dari
        // localStorage 'shifts'/'shift_schedule' (peninggalan versi lama,
        // tidak pernah tahu soal Jenis Jadwal per karyawan atau Jadwal Jaga
        // Operator, makanya selalu nampilin "Pagi (08:00-17:00)" default
        // walau Jenis Jadwal karyawan sudah diganti admin).
        if (shiftEl) {
            shiftEl.textContent = 'Shift: Memuat...';
            try {
                const currentUser = auth.getCurrentUser();
                const userId = currentUser?.employeeId || currentUser?.id;
                const result = await api.checkAttendanceAccess(userId);

                if (result && result.success && result.data && result.data.canAccess) {
                    const info = result.data;
                    const sessions = info.sessions || [];
                    const masuk  = sessions.find(s => s.field === 'clockIn');
                    const pulang = sessions.find(s => s.field === 'clockOut');
                    const jamKerja = (masuk && pulang) ? `${masuk.time} - ${pulang.time}` : '';
                    const namaShift = String(info.shift == null ? '' : info.shift).replace(/\s*\(\s*(?:sen(?:in)?|sel(?:asa)?|rab(?:u)?|kam(?:is)?|jum(?:at|'at)?|sab(?:tu)?|min(?:ggu)?)(?:\s*[-–,&/]\s*(?:sen(?:in)?|sel(?:asa)?|rab(?:u)?|kam(?:is)?|jum(?:at|'at)?|sab(?:tu)?|min(?:ggu)?))*\s*\)\s*$/i, '').trim() || info.shift; // tampilan saja: "Reguler (Sen-Kam)" -> "Reguler"
                    shiftEl.textContent = jamKerja ? `Shift: ${namaShift} (${jamKerja})` : `Shift: ${namaShift}`;
                } else {
                    const msg = (result && result.data && result.data.message) || 'Tidak ada jadwal';
                    shiftEl.textContent = `Shift: Libur (${msg})`;
                }
            } catch (e) {
                console.error('Gagal ambil info shift untuk welcome card:', e);
                shiftEl.textContent = 'Shift: -';
            }
        }
    },

    /**
     * Kartu "Selamat Ulang Tahun" - muncul di dashboard SIAPA SAJA (bukan
     * cuma akun yang berulang tahun sendiri) kalau HARI INI cocok dengan
     * tanggal & bulan lahir SALAH SATU karyawan (field Tanggal Lahir di
     * profil, disimpan sebagai "YYYY-MM-DD" dari <input type="date">) -
     * supaya rekan kerja lain ikut tahu & merayakan, bukan cuma terlihat
     * oleh orang yang berulang tahun itu sendiri. Tahun lahir sengaja
     * diabaikan - yang dicocokkan cuma tanggal & bulan. Data tanggalLahir
     * SEMUA karyawan (this.allEmployees) sudah dimuat lebih dulu di sini
     * juga (dipakai fitur "Kehadiran Tim"), jadi tidak ada data tambahan
     * yang perlu diambil untuk ini.
     */
    updateBirthdayCard() {
        const card = document.getElementById('birthday-card');
        if (!card) return;

        const today = dateTime.getWitaParts();
        const todayMonth = today.month;
        const todayDate = today.day;

        const birthdayNames = (this.allEmployees || [])
            .filter(e => {
                const m = String(e?.tanggalLahir || '').match(/^\d{4}-(\d{2})-(\d{2})/);
                if (!m) return false;
                return Number(m[1]) === todayMonth && Number(m[2]) === todayDate;
            })
            .map(e => e.nama || e.name)
            .filter(Boolean);

        if (birthdayNames.length > 0) {
            card.style.display = 'flex';
            const msgEl = document.getElementById('birthday-message');
            const namesText = birthdayNames.length === 1
                ? birthdayNames[0]
                : birthdayNames.slice(0, -1).join(', ') + ' & ' + birthdayNames[birthdayNames.length - 1];
            if (msgEl) msgEl.textContent = `Selamat Ulang Tahun, ${namesText}!`;
        } else {
            card.style.display = 'none';
        }
    },

    // Dropdown "Bulan Ini / Bulan Lalu" di kartu Statistik Kehadiran
    bindStatsPeriod() {
        const sel = document.querySelector('.stats-card .select-period');
        if (!sel || sel._periodBound) return;
        sel._periodBound = true;
        sel.addEventListener('change', () => this.updateStats());
    },

    // [TAMBAHAN 2026-12-22] Efek loading kartu Statistik Kehadiran: progress bar yang melambat mendekati 90%,
    // lalu meluncur ke 100% dan memudar begitu semua data siap (atau paling lama 15 detik).
    _statLoad: { aktif: false, val: 0, timer: null, guard: null },

    _statLoadMulai() {
        const L = this._statLoad;
        const card = document.querySelector('.stats-card');
        if (!card || L.aktif) return;
        L.aktif = true; L.val = 0;
        let bar = card.querySelector('.stats-progress');
        if (!bar) {
            bar = document.createElement('div');
            bar.className = 'stats-progress';
            bar.innerHTML = '<i></i>';
            card.appendChild(bar);
        }
        const fill = bar.firstElementChild;
        bar.classList.remove('selesai');
        fill.style.transition = 'none';
        fill.style.width = '0%';
        void fill.offsetWidth;
        fill.style.transition = '';
        card.classList.add('stats-loading');
        L.timer = setInterval(() => {
            L.val += (90 - L.val) * 0.07 + 0.2;
            fill.style.width = Math.min(90, L.val).toFixed(1) + '%';
        }, 150);
        L.guard = setTimeout(() => this._statLoadSelesai(), 15000);
    },

    _statLoadSelesai() {
        const L = this._statLoad;
        if (!L.aktif) return;
        L.aktif = false;
        clearInterval(L.timer); clearTimeout(L.guard);
        const card = document.querySelector('.stats-card');
        const bar = card && card.querySelector('.stats-progress');
        if (bar) bar.firstElementChild.style.width = '100%';
        setTimeout(() => {
            if (L.aktif) return; // keburu mulai lagi (ganti bulan)
            if (card) card.classList.remove('stats-loading');
            if (bar) bar.classList.add('selesai');
        }, 450);
    },

    // [PERBAIKAN 2026-12-22] Statistik Kehadiran memakai aturan hitung yang SAMA dengan badge Riwayat Absensi
    // (absensi.renderHistoryStats): Hadir per hari (termasuk Izin/Cuti, Kendala Teknis/SPK, tanggal merah),
    // Terlambat per sesi, Tidak Hadir per sesi + hari terjadwal tanpa absen, Total = baris + hari tidak hadir + tanggal merah.
    // Data pendukung (config shift, tanggal merah, jadwal wajib) dimuat di latar belakang lalu kartu digambar ulang.
    _statKonteks: {},

    _muatKonteksStatistik(ym) {
        const k = this._statKonteks;
        const user = auth.getCurrentUser();
        if (!user) return;
        const tahun = ym.split('-')[0];
        const id = String(user.employeeId || user.id);
        const ulang = () => { try { this.updateStats(); } catch (e) { } };

        if (!k.cfg && !k._cfgMuat && typeof getShiftTypesConfigFull === 'function') {
            k._cfgMuat = true;
            getShiftTypesConfigFull().then(c => { k.cfg = c; ulang(); }).catch(() => { k._cfgMuat = false; });
        }
        k.libur = k.libur || {};
        if (!k.libur[tahun] && !k['_liburMuat' + tahun]) {
            k['_liburMuat' + tahun] = true;
            api.getHolidayDates(tahun).then(res => {
                k.libur[tahun] = (res && res.success && res.data) ? res.data : {};
                ulang();
            }).catch(() => { k['_liburMuat' + tahun] = false; });
        }
        k.jadwal = k.jadwal || {};
        if (k.jadwal[ym] === undefined) {
            k.jadwal[ym] = null; // sedang dimuat
            const [y, m] = ym.split('-').map(Number);
            const akhir = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
            api.getJadwalWajibRekap(`${ym}-01`, akhir).then(res => {
                if (!res || res.success === false || !res.data || !res.data.byUser) { delete k.jadwal[ym]; return; }
                k.jadwal[ym] = { wajib: res.data.byUser[id] || [], today: res.data.today || '' };
                ulang();
            }).catch(() => { delete k.jadwal[ym]; });
        }
    },

    updateStats() {
        // Hanya satu BULAN (WITA): bulan berjalan, atau bulan lalu kalau dropdown
        // "Bulan Lalu" dipilih. Sebelumnya semua data 6 bulan terakhir ikut dihitung.
        const nowW = dateTime.getWitaParts();
        const sel = document.querySelector('.stats-card .select-period');
        const offset = sel && sel.selectedIndex === 1 ? 1 : 0;
        let y = nowW.year, m = nowW.month - offset;
        if (m < 1) { m = 12; y -= 1; }
        const ym = `${y}-${String(m).padStart(2, '0')}`;

        this._muatKonteksStatistik(ym);
        const k = this._statKonteks;
        const low = v => String(v || '').toLowerCase();

        // Sama seperti Riwayat Absensi: tandai Pulang TRD yang tidak terisi, lalu ambil bulan ini saja.
        const semua = (typeof PotonganAbsensi !== 'undefined' && PotonganAbsensi.tandaiPulangTRD)
            ? PotonganAbsensi.tandaiPulangTRD(this.attendanceData || []) : (this.attendanceData || []);
        const rows = semua.filter(a => String(a.date || '').startsWith(ym));

        // Hari terjadwal tanpa absen (belum dihitung bila belum ada data jadwal) & tanggal merah.
        let hariTidakHadir = 0, hariMerah = 0;
        const abs = window.absensi;
        const jd = k.jadwal && k.jadwal[ym];
        if (jd) {
            let pending = [];
            try { pending = abs._buildSyntheticPendingIzinRows.call({ _izinDataForHistory: this.myIzin || [] }, rows, ym); } catch (e) { }
            const ada = new Set([...rows, ...pending].map(r => r.date));
            hariTidakHadir = jd.wajib.filter(d => d.startsWith(ym) && !ada.has(d) && d !== jd.today).length;
        }
        if (abs && k.cfg) {
            try {
                hariMerah = abs._buildSyntheticLiburRows(rows, ym, k.cfg, (k.libur || {})[String(y)] || {})
                    .filter(r => r._liburIsHoliday).length;
            } catch (e) { }
        }

        const HADIR = ['hadir', 'ontime', 'terlambat', 'late', 'izin', 'cuti'];
        // [DIUBAH 22 Desember 2026] Tanggal merah TIDAK dihitung sebagai Hadir (sama dengan badge Hadir di Riwayat Absensi & Rekap admin).
        let present = rows.filter(a => HADIR.includes(low(a.status))).length;
        let absent = 0;
        rows.forEach(r => {
            let khusus = false;
            ['clockIn', 'breakStart', 'breakEnd', 'clockOut'].forEach(f => {
                if (r[f] === 'Tidak Hadir') absent++;
                else if (r[f] === 'Hadir (Kendala Teknis)' || r[f] === 'SPK') khusus = true;
            });
            if (khusus && !HADIR.includes(low(r.status))) present++;
        });
        absent += hariTidakHadir;

        let late = rows.filter(a => ['terlambat', 'late'].includes(low(a.status))).length;
        if (k.cfg && typeof hitungTerlambatSesi === 'function') {
            const t = hitungTerlambatSesi(k.cfg, rows, false);
            if (t !== null) late = t;
        }

        // Tanggal merah juga tidak masuk pembagi persentase, supaya karyawan yang hadir di semua hari kerja tetap 100%.
        const total = rows.length + hariTidakHadir;
        const presentPercent = total > 0 ? Math.min(100, Math.round((present / total) * 100)) : 0;

        // Update center text
        const donutValue = document.querySelector('.donut-value');
        if (donutValue) {
            donutValue.textContent = `${presentPercent}%`;
        }

        // Busur donut mengikuti data. Terlambat sudah termasuk Hadir, jadi busur Hadir dikurangi
        // porsi terlambat (maks. sebanyak hari hadir) agar total busur tidak melebihi 100%.
        const CIRC = 2 * Math.PI * 40;
        const lateDays = Math.min(late, present);
        const arcLen = n => total > 0 ? Math.max(0, Math.min(CIRC, (n / total) * CIRC)) : 0;
        const arcs = [['present', present - lateDays], ['late', lateDays], ['absent', Math.min(absent, Math.max(0, total - present))]];
        let arcStart = 0;
        arcs.forEach(([cls, n]) => {
            const el = document.querySelector('.donut-fill.' + cls);
            if (!el) return;
            const len = arcLen(n);
            el.style.strokeDasharray = `${len} ${CIRC}`;
            el.style.strokeDashoffset = `${-arcStart}`;
            el.style.opacity = len > 0 ? '1' : '0';
            arcStart += len;
        });

        // Update legend (angka sama dengan badge Riwayat Absensi)
        const legendValues = document.querySelectorAll('.legend-value');
        if (legendValues.length >= 3) {
            legendValues[0].textContent = `${present} hari`;
            legendValues[1].textContent = `${late} hari`;
            legendValues[2].textContent = `${absent} hari`;
        }

        // Efek loading berhenti begitu config shift, tanggal merah, dan jadwal bulan ini sudah termuat.
        if (k.cfg && (k.libur || {})[String(y)] && k.jadwal && k.jadwal[ym]) this._statLoadSelesai();
        else this._statLoadMulai();
    },

    updateSessionInfo() {
        // Get today's attendance
        const today = dateTime.getLocalDate();
        const attendance = this.attendanceData;
        const todayAttendance = attendance.find(a => a.date === today);

        const clockInEl = document.getElementById('dashboard-clock-in');
        const clockOutEl = document.getElementById('dashboard-clock-out');
        const durationEl = document.getElementById('dashboard-duration');

        if (clockInEl) clockInEl.textContent = '--:--';
        if (clockOutEl) clockOutEl.textContent = '--:--';
        if (durationEl) durationEl.textContent = '0j 0m';

        if (todayAttendance) {
            if (clockInEl) clockInEl.textContent = todayAttendance.clockIn || '--:--';
            if (clockOutEl) clockOutEl.textContent = todayAttendance.clockOut || '--:--';

            const excusedStatuses = ['izin', 'cuti'];
            if (todayAttendance.isDinasLuar || excusedStatuses.includes(String(todayAttendance.status || '').toLowerCase())) {
                if (durationEl) durationEl.textContent = todayAttendance.clockIn || '-';
            } else if (todayAttendance.clockIn && todayAttendance.clockOut && durationEl) {
                // PERBAIKAN: kolom Pulang bisa berisi TEKS (mis. "Izin Keluar
                // Kantor" - lihat _markSessionAsExcused di Attendance.gs),
                // bukan jam, sehingga hitungan lama menghasilkan "NaNj NaNm".
                // _workDurationLabel() menangani kasus itu (lihat di bawah).
                durationEl.textContent = this._workDurationLabel(todayAttendance) || '-';
            }
        }

        // [TAMBAHAN] Hari ini sedang CUTI (sudah disetujui penuh) -> kartu
        // "Sesi Hari Ini" ikut menampilkan cuti, bukan jam absen / "0j 0m" /
        // "Aktif". Dibaca dari data cuti karyawan (this.myLeaves) yang sudah
        // dimuat dashboard, jadi tetap benar walau di Attendance hari itu
        // sudah terlanjur ada jam Masuk asli (cuti disetujui belakangan).
        const badgeEl = document.querySelector('#page-dashboard .session-card .status-badge');
        if (badgeEl) {
            badgeEl.classList.add('active');
            badgeEl.classList.remove('on-leave');
            badgeEl.textContent = 'Aktif';
        }
        const cutiHariIni = this._getApprovedLeaveToday(today);
        if (cutiHariIni) {
            const labelCuti = this._leaveLabel(cutiHariIni);
            if (clockInEl) clockInEl.textContent = labelCuti;
            if (clockOutEl) clockOutEl.textContent = labelCuti;
            if (durationEl) durationEl.textContent = labelCuti;
            if (badgeEl) {
                badgeEl.classList.remove('active');
                badgeEl.classList.add('on-leave');
                badgeEl.textContent = 'Cuti';
            }
        }
    },

    // Cuti milik karyawan ini yang sudah disetujui penuh & rentang
    // tanggalnya mencakup `today` (format YYYY-MM-DD), atau null.
    _getApprovedLeaveToday(today) {
        const ymd = (v) => String(v || '').substring(0, 10);
        return (this.myLeaves || []).find(l =>
            l && String(l.status || '').toLowerCase() === 'approved' &&
            ymd(l.startDate) && ymd(l.endDate) &&
            ymd(l.startDate) <= today && today <= ymd(l.endDate)
        ) || null;
    },

    _leaveLabel(leave) {
        const labels = {
            annual: 'Cuti Tahunan',
            important: 'Cuti Alasan Penting',
            sick: 'Cuti Sakit',
            besar: 'Cuti Besar',
            maternity: 'Cuti Bersalin'
        };
        return leave.typeLabel || labels[leave.type] || 'Cuti';
    },

    updateProgressBar() {
        const now = dateTime.getWitaParts();
        const currentHour = now.hour;
        const currentMinute = now.minute;
        const currentTime = currentHour + (currentMinute / 60);

        // Assuming 8-hour work day from 8 AM to 5 PM
        const startHour = 8;
        const endHour = 17;
        const totalHours = endHour - startHour;

        let progress = ((currentTime - startHour) / totalHours) * 100;
        progress = Math.max(0, Math.min(100, progress));

        // Sudah absen pulang hari ini -> progress penuh
        const _today = dateTime.getLocalDate();
        const _ta = (this.attendanceData || []).find(x => x.date === _today);
        if (_ta && _ta.clockIn && _ta.clockOut) progress = 100;

        const progressFill = document.getElementById('work-progress');
        if (progressFill) {
            progressFill.style.width = `${progress}%`;
        }
    },

    updateWeeklyChart() {
        const barItems = document.querySelectorAll('.bar-chart .bar-item');
        if (!barItems.length) return;

        // Tentukan tanggal Senin minggu ini
        const today = new Date();
        const dayOfWeek = today.getDay(); // 0=Min, 1=Sen, ... 6=Sab
        const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
        const monday = new Date(today);
        monday.setDate(today.getDate() + diffToMonday);

        // Cari durasi kerja maksimum minggu ini untuk skala tinggi bar (default 8 jam)
        const attendance = this.attendanceData;
        const durations = [];

        barItems.forEach((item, idx) => {
            const dayDate = new Date(monday);
            dayDate.setDate(monday.getDate() + idx);
            const dayStr = this._formatDateYMD(dayDate);

            const record = attendance.find(a => a.date === dayStr);
            const fillEl = item.querySelector('.bar-fill');
            if (!fillEl) return;

            const isWeekend = idx >= 5; // Sab, Min
            const isFuture = dayDate > today && dayStr !== this._formatDateYMD(today);

            let hours = 0;
            const recordStatusLower = record ? String(record.status || '').toLowerCase() : '';
            if (record && record.isDinasLuar) {
                hours = 8; // dianggap 1 hari kerja penuh untuk keperluan grafik
            } else if (record && (recordStatusLower === 'izin' || recordStatusLower === 'cuti')) {
                hours = 0; // Izin/Cuti bukan jam kerja - biarkan 0, bukan NaN
            } else if (record && record.clockIn && record.clockOut) {
                // Sama seperti badge Durasi Kerja: aman untuk Pulang berisi teks
                // (mis. "Izin Keluar Kantor") - hasilnya 0, bukan NaN.
                const _durLabel = this._workDurationLabel(record);
                hours = _durLabel ? this._durationToHours(_durLabel) : 0;
            } else if (record && record.clockIn) {
                hours = 0.5; // Sudah clock in tapi belum clock out, tampilkan sedikit
            }
            durations.push(isWeekend || isFuture ? 0 : hours);

            const heightPercent = isWeekend || isFuture ? 0 : Math.min(100, Math.round((hours / 8) * 100));
            fillEl.style.height = `${heightPercent}%`;
            fillEl.classList.toggle('weekend', isWeekend);
        });
    },

    /**
     * [TAMBAHAN 2026-09-16, permintaan admin] 3 kartu di bawah ini
     * ("Kehadiran Minggu Ini"/"Aktivitas Terbaru"/"Kehadiran Tim")
     * digantikan oleh 3 fungsi baru di bawah - "Statistik Golongan",
     * "Statistik Tingkat Pendidikan", "Pensiun 1 Tahun Yang Akan Datang".
     * Fungsi lama (updateWeeklyChart/renderRecentActivity/
     * renderTeamAttendance) SENGAJA dibiarkan tetap ada di bawah, cuma
     * tidak dipanggil lagi dari init() - jaga-jaga kalau suatu saat mau
     * dipakai lagi, dan supaya perubahan ini tidak perlu menghapus kode
     * yang sudah ada.
     */
    renderGolonganChart() {
        const container = document.getElementById('dashboard-golongan-chart');
        if (!container) return;

        const counts = {};
        (this.allEmployees || []).forEach(e => {
            const g = String(e.golongan || '').trim();
            if (!g) return;
            counts[g] = (counts[g] || 0) + 1;
        });

        const entries = Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
        if (entries.length === 0) {
            container.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:1rem;font-size:0.85rem;">Belum ada data golongan</p>';
            return;
        }

        const max = Math.max(...entries.map(e => e[1]));
        container.innerHTML = entries.map(([label, count]) => `
            <div class="bar-item">
                <span class="bar-value">${count}</span>
                <div class="bar-fill" style="height: ${Math.max(4, Math.round((count / max) * 100))}%"></div>
                <span class="bar-label">${label}</span>
            </div>
        `).join('');
    },

    renderPendidikanChart() {
        const container = document.getElementById('dashboard-pendidikan-chart');
        if (!container) return;

        const counts = {};
        (this.allEmployees || []).forEach(e => {
            const p = String(e.pendidikan || '').trim();
            if (!p) return;
            counts[p] = (counts[p] || 0) + 1;
        });

        // Urutan jenjang dari rendah ke tinggi (supaya bar-nya berurutan
        // logis, bukan alfabetis) - nilai yang tidak ada di daftar ini
        // (data lama/format lain) tetap ditampilkan, diletakkan di akhir.
        const ORDER = ['SD', 'SLTP', 'SLTA', 'SMK', 'STM', 'D3', 'D4', 'Strata 1', 'Strata 2', 'Strata 3'];
        const entries = Object.entries(counts).sort((a, b) => {
            const ia = ORDER.indexOf(a[0]), ib = ORDER.indexOf(b[0]);
            if (ia === -1 && ib === -1) return a[0].localeCompare(b[0]);
            if (ia === -1) return 1;
            if (ib === -1) return -1;
            return ia - ib;
        });

        if (entries.length === 0) {
            container.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:1rem;font-size:0.85rem;">Belum ada data pendidikan</p>';
            return;
        }

        const max = Math.max(...entries.map(e => e[1]));
        container.innerHTML = entries.map(([label, count]) => `
            <div class="bar-item">
                <span class="bar-value">${count}</span>
                <div class="bar-fill" style="height: ${Math.max(4, Math.round((count / max) * 100))}%"></div>
                <span class="bar-label">${label}</span>
            </div>
        `).join('');
    },

    /**
     * "1 Tahun Yang Akan Datang" diartikan: pensiun TAHUN INI atau TAHUN
     * DEPAN (data "Tahun Pensiun" di profil karyawan cuma menyimpan
     * ANGKA TAHUN, bukan tanggal lengkap - lihat field p-tahunPensiun di
     * karyawan.js, otomatis Tahun Lahir + 56, bisa diubah manual admin) -
     * ini pendekatan yang paling masuk akal dengan granularitas data yang
     * ada (tidak bisa hitung "persis 12 bulan dari sekarang" tanpa
     * tanggal lengkap).
     */
    /**
     * Format tanggal pensiun: ambil tanggal & bulan dari tanggalLahir
     * (format input date "YYYY-MM-DD"), lalu gabungkan dengan tahunPensiun.
     * Contoh: tanggalLahir "1971-06-11" + tahunPensiun "2027" -> "11 Juni 2027".
     * Kalau tanggalLahir tidak ada/tidak valid, fallback ke tahunPensiun saja.
     */
    formatTanggalPensiun(tanggalLahir, tahunPensiun) {
        const bulanIndo = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        if (tanggalLahir) {
            const m = String(tanggalLahir).match(/-(\d{2})-(\d{2})$/);
            if (m) {
                const bulanIdx = parseInt(m[1], 10) - 1;
                const tanggal = parseInt(m[2], 10);
                if (bulanIdx >= 0 && bulanIdx < 12 && !isNaN(tanggal)) {
                    return `${tanggal} ${bulanIndo[bulanIdx]} ${tahunPensiun}`;
                }
            }
        }
        return String(tahunPensiun || '-');
    },

    renderPensiunTable() {
        const container = document.getElementById('dashboard-pensiun-table');
        if (!container) return;

        const currentYear = new Date().getFullYear();
        const list = (this.allEmployees || [])
            .filter(e => {
                const ty = parseInt(e.tahunPensiun, 10);
                return !isNaN(ty) && (ty === currentYear || ty === currentYear + 1);
            })
            .sort((a, b) => (parseInt(a.tahunPensiun, 10) - parseInt(b.tahunPensiun, 10)) || String(a.name || '').localeCompare(String(b.name || '')));

        if (list.length === 0) {
            container.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:1rem;font-size:0.85rem;">Tidak ada karyawan yang pensiun dalam 1 tahun ke depan</p>';
            return;
        }

        container.innerHTML = `
            <div style="overflow-x:auto;padding:0 var(--spacing-md) var(--spacing-md);">
            <table style="width:100%;border-collapse:collapse;font-size:0.82rem;white-space:nowrap;">
                <thead>
                    <tr style="text-align:left;color:var(--text-muted);">
                        <th style="padding:0.5rem 0.5rem 0.5rem 0;">NIK</th>
                        <th style="padding:0.5rem;">Nama</th>
                        <th style="padding:0.5rem;">TTL</th>
                        <th style="padding:0.5rem;">Tahun Pensiun</th>
                    </tr>
                </thead>
                <tbody>
                    ${list.map(e => {
                        const ttl = (e.tempatLahir || e.tanggalLahir)
                            ? `${e.tempatLahir || ''}${e.tempatLahir && e.tanggalLahir ? ', ' : ''}${e.tanggalLahir || ''}`
                            : '-';
                        return `
                        <tr style="border-top:1px solid var(--border-color);">
                            <td style="padding:0.5rem 0.5rem 0.5rem 0;">${e.nik || '-'}</td>
                            <td style="padding:0.5rem;">${e.name || '-'}</td>
                            <td style="padding:0.5rem;">${ttl}</td>
                            <td style="padding:0.5rem;">${this.formatTanggalPensiun(e.tanggalLahir, e.tahunPensiun)}</td>
                        </tr>`;
                    }).join('')}
                </tbody>
            </table>
            </div>
        `;
    },

    renderRecentActivity() {
        const container = document.getElementById('dashboard-recent-activity');
        if (!container) return;

        const activities = [];

        (this.attendanceData || []).forEach(att => {
            if (att.clockIn) {
                activities.push({
                    title: 'Clock In',
                    icon: 'clock-in',
                    iconClass: 'fa-sign-in-alt',
                    timestamp: this._toTimestamp(att.verificationTimestamp || `${att.date}T${att.clockIn}`)
                });
            }
            if (att.clockOut) {
                activities.push({
                    title: 'Clock Out',
                    icon: 'clock-out',
                    iconClass: 'fa-sign-out-alt',
                    timestamp: this._toTimestamp(`${att.date}T${att.clockOut}`)
                });
            }
        });

        (this.myLeaves || []).forEach(l => {
            activities.push({
                title: 'Mengajukan Cuti',
                icon: 'leave',
                iconClass: 'fa-umbrella-beach',
                timestamp: this._toTimestamp(l.appliedAt)
            });
        });

        (this.myIzin || []).forEach(i => {
            activities.push({
                title: i.type === 'sick' ? 'Izin Sakit' : (i.typeLabel || 'Mengajukan Izin'),
                icon: 'leave',
                iconClass: 'fa-file-medical',
                timestamp: this._toTimestamp(i.appliedAt)
            });
        });

        (this.myJurnals || []).forEach(j => {
            activities.push({
                title: 'Mengisi Jurnal',
                icon: 'journal',
                iconClass: 'fa-edit',
                timestamp: this._toTimestamp(j.updatedAt)
            });
        });

        const sorted = activities
            .filter(a => a.timestamp && !isNaN(a.timestamp))
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, 5);

        if (sorted.length === 0) {
            container.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:1rem;font-size:0.85rem;">Belum ada aktivitas</p>';
            return;
        }

        container.innerHTML = sorted.map(act => `
            <div class="activity-item">
                <div class="activity-icon ${act.icon}"><i class="fas ${act.iconClass}"></i></div>
                <div class="activity-content">
                    <p class="activity-title">${act.title}</p>
                    <p class="activity-time">${this._formatRelativeTime(act.timestamp)}</p>
                </div>
            </div>
        `).join('');
    },

    renderTeamAttendance() {
        const countEl = document.getElementById('dashboard-team-count');
        const avatarsEl = document.getElementById('dashboard-team-avatars');
        const onlineEl = document.getElementById('dashboard-team-online');
        const offlineEl = document.getElementById('dashboard-team-offline');
        if (!countEl || !avatarsEl) return;

        const employees = this.allEmployees || [];
        const total = employees.length;
        const todayStr = dateTime.getLocalDate();

        // "Online" = sudah Clock In hari ini & belum Clock Out
        const onlineUserIds = new Set(
            (this.allAttendance || [])
                .filter(a => a.date === todayStr && a.clockIn && !a.clockOut)
                .map(a => String(a.userId))
        );

        const onlineCount = employees.filter(e => onlineUserIds.has(String(e.id))).length;
        const offlineCount = Math.max(0, total - onlineCount);

        countEl.textContent = `${total} orang`;
        if (onlineEl) onlineEl.textContent = onlineCount;
        if (offlineEl) offlineEl.textContent = offlineCount;

        const colors = ['F59E0B', '3B82F6', '10B981', 'EF4444', '8B5CF6', 'EC4899', '14B8A6'];
        const shown = employees.slice(0, 5);
        const extra = Math.max(0, total - shown.length);

        avatarsEl.innerHTML = shown.map((emp, idx) => {
            const src = getAvatarUrl(emp) || `https://ui-avatars.com/api/?name=${encodeURIComponent(emp.name || '?')}&background=${colors[idx % colors.length]}&color=fff`;
            return `<img src="${src}" alt="${emp.name || 'Karyawan'}">`;
        }).join('') + (extra > 0 ? `<div class="avatar-more">+${extra}</div>` : '');
    },

    _toTimestamp(value) {
        if (!value) return NaN;
        const t = new Date(value).getTime();
        return isNaN(t) ? NaN : t;
    },

    _formatRelativeTime(timestamp) {
        const diffMs = Date.now() - timestamp;
        if (diffMs < 0) return 'baru saja';
        const minutes = Math.floor(diffMs / 60000);
        if (minutes < 1) return 'baru saja';
        if (minutes < 60) return `${minutes} menit yang lalu`;
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return `${hours} jam yang lalu`;
        const days = Math.floor(hours / 24);
        if (days === 1) return 'Kemarin';
        if (days < 30) return `${days} hari yang lalu`;
        const months = Math.floor(days / 30);
        return `${months} bulan yang lalu`;
    },

    _formatDateYMD(d) {
        const local = new Date(d.getTime() - (d.getTimezoneOffset() * 60000));
        return local.toISOString().split('T')[0];
    },

    // "08:15" / "8:15" / "08:15:30" -> true; teks seperti "Izin Keluar
    // Kantor", "Tidak Hadir", "Menunggu Approval" -> false
    _isClockTime(v) {
        return /^\d{1,2}:\d{2}(:\d{2})?$/.test(String(v == null ? '' : v).trim());
    },

    // Label durasi kerja ("7j 30m") untuk satu catatan absensi, atau null
    // kalau memang tidak bisa dihitung (jam Masuk/Pulang bukan jam valid).
    //
    // Khusus Izin Keluar Kantor mode "Sampai Pulang" (karyawan tidak balik
    // ke kantor): kolom Pulang diisi teks "Izin Keluar Kantor" oleh backend,
    // bukan jam. Waktu kerjanya dihitung dari jam Masuk sampai JAM KELUAR di
    // surat izinnya (jamKeluar) - dicari lewat excusedRefId di data izin
    // milik karyawan (this.myIzin).
    _workDurationLabel(record) {
        if (!record || !this._isClockTime(record.clockIn)) return null;

        let end = record.clockOut;
        if (!this._isClockTime(end)) {
            if (record.excusedRefType !== 'keluar_kantor') return null;
            const izin = (this.myIzin || []).find(i => String(i.id) === String(record.excusedRefId));
            if (!izin || !this._isClockTime(izin.jamKeluar)) return null;
            end = izin.jamKeluar;
        }

        // Samakan ke format HH:mm (form izin bisa menyimpan "8:15" tanpa nol di depan)
        const pad = (t) => String(t).trim().split(':').slice(0, 2).map(x => x.padStart(2, '0')).join(':');
        const start = pad(record.clockIn);
        end = pad(end);

        // Jam keluar lebih awal dari jam masuk = data tidak masuk akal -> jangan tampilkan angka negatif
        if (end < start) return null;
        return dateTime.calculateDuration(start, end);
    },

    _durationToHours(durationLabel) {
        // Fallback parser untuk label seperti "7j 30m"
        if (!durationLabel) return 0;
        const match = String(durationLabel).match(/(\d+)j\s*(\d+)?m?/);
        if (!match) return 0;
        const h = parseInt(match[1] || '0', 10);
        const m = parseInt(match[2] || '0', 10);
        return h + (m / 60);
    }
};

// Global init function called by router
window.initDashboard = async () => {
    await dashboard.init();
};

// Auto-update progress every minute
setInterval(() => {
    if (document.getElementById('page-dashboard')?.classList.contains('active')) {
        dashboard.updateProgressBar();
    }
}, 60000);


// ===== Aksi Cepat: folder "Semua Menu" =====
// Menampilkan SEMUA menu sidebar karyawan (yang sedang terlihat sesuai role/hak
// akses) dalam panel grid dengan animasi muncul seperti folder di HP. Daftarnya
// dibaca langsung dari #employee-menu, jadi otomatis ikut kalau menu bertambah.
window.quickMenu = {
    _colors: ['#028ED8', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9', '#EC4899', '#14B8A6', '#6366F1'],

    _items() {
        const nav = document.getElementById('employee-menu');
        if (!nav) return [];
        return Array.from(nav.querySelectorAll('.nav-item'))
            .filter(li => !li.classList.contains('hidden'))
            .map(li => {
                const a = li.querySelector('.nav-link');
                const icon = li.querySelector('.nav-link > i');
                const label = li.querySelector('.nav-link > span:not(.nav-pending-badge)');
                return {
                    page: li.dataset.page || '',
                    external: !!li.dataset.external,
                    href: a ? a.href : '',
                    icon: icon ? icon.className : 'fas fa-circle',
                    label: label ? label.textContent.trim() : ''
                };
            })
            .filter(it => it.label);
    },

    refreshPreview() {
        const box = document.getElementById('quick-menu-preview');
        if (!box) return;
        box.innerHTML = this._items().slice(0, 9).map(it => `<i class="${it.icon}"></i>`).join('');
    },

    open(origin, opts) {
        this.close(true);
        opts = opts || {};
        const items = this._items();
        // Dibuka dari panah bottom bar (mobile): tambah tile Logout di akhir
        if (opts.logout) items.push({ action: 'logout', icon: 'fas fa-sign-out-alt', label: 'Logout', color: '#EF4444' });
        if (!items.length) return;
        const btn = (origin && origin.getBoundingClientRect) ? origin : document.getElementById('quick-menu-btn');
        this._origin = btn;
        if (btn) btn.classList.add('open');
        const el = document.createElement('div');
        el.className = 'qm-overlay';
        el.id = 'qm-overlay';
        el.innerHTML = `<div class="qm-panel" role="dialog" aria-label="Semua Menu">
            <div class="qm-title">Semua Menu</div>
            <div class="qm-grid">${items.map((it, i) => `
                <button type="button" class="qm-item" style="--i:${i}" data-idx="${i}">
                    <span class="qm-ic" style="background:${it.color || this._colors[i % this._colors.length]}"><i class="${it.icon}"></i></span>
                    <span class="qm-lb"></span>
                </button>`).join('')}</div>
        </div>`;
        el.querySelectorAll('.qm-lb').forEach((n, i) => { n.textContent = items[i].label; });
        // Animasi membesar dari posisi tombol folder
        const panel = el.querySelector('.qm-panel');
        if (btn) {
            const r = btn.getBoundingClientRect();
            panel.style.transformOrigin = `${r.left + r.width / 2}px ${r.top + r.height / 2}px`;
        }
        el.addEventListener('click', (e) => {
            if (e.target === el) { this.close(); return; }
            const b = e.target.closest('.qm-item');
            if (!b) return;
            const it = items[Number(b.dataset.idx)];
            this.close();
            if (it.action === 'logout') { if (window.auth) auth.handleLogout(); return; }
            if (it.external && it.href) window.open(it.href, '_blank', 'noopener');
            else if (it.page) router.navigate(it.page);
        });
        this._esc = (e) => { if (e.key === 'Escape') this.close(); };
        document.addEventListener('keydown', this._esc);
        document.body.appendChild(el);
        requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
    },

    close(immediate) {
        const el = document.getElementById('qm-overlay');
        if (this._esc) { document.removeEventListener('keydown', this._esc); this._esc = null; }
        if (this._origin) { this._origin.classList.remove('open'); this._origin = null; }
        if (!el) return;
        if (immediate) { el.remove(); return; }
        el.classList.remove('show');
        setTimeout(() => el.remove(), 300);
    },

    init() {
        this.refreshPreview();
        const nav = document.getElementById('employee-menu');
        if (nav && window.MutationObserver) {
            new MutationObserver(() => this.refreshPreview())
                .observe(nav, { attributes: true, attributeFilter: ['class'], subtree: true });
        }
    }
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => quickMenu.init());
else quickMenu.init();


// ===== Aksi Cepat gaya BRImo: grid semua menu =====
// Menampilkan Masuk/Pulang + SEMUA menu sidebar karyawan yang sedang terlihat
// (otomatis ikut hak akses/role, dan juga saat Admin masuk Mode Karyawan)
// sebagai grid ikon. 2 baris pertama langsung terlihat, sisanya dibuka lewat
// tombol "Lainnya". Kolom pencarian memfilter menu.
window.quickActions = {
    _colors: ['#028ED8', '#F59E0B', '#10B981', '#8B5CF6', '#EF4444', '#0EA5E9', '#EC4899', '#14B8A6', '#6366F1'],
    _open: false,
    _query: '',

    _list() {
        const base = [
            { page: 'absensi', icon: 'fas fa-sign-in-alt', label: 'Masuk', color: '#10B981' },
            { page: 'absensi', icon: 'fas fa-sign-out-alt', label: 'Pulang', color: '#EF4444' }
        ];
        const menus = (window.quickMenu ? quickMenu._items() : []).filter(it => it.page !== 'dashboard');
        const rest = menus.map((it, i) => Object.assign({}, it, { color: this._colors[(i + 2) % this._colors.length] }));
        return base.concat(rest);
    },

    render() {
        const grid = document.getElementById('qa-grid');
        if (!grid) return;
        const q = this._query.trim().toLowerCase();
        const all = this._list();
        const items = q ? all.filter(it => it.label.toLowerCase().includes(q)) : all;
        this._items = items;
        grid.innerHTML = items.map((it, i) => `
            <button type="button" class="qa-item" data-idx="${i}">
                <span class="qa-ic" style="background:${it.color}1f;color:${it.color}"><i class="${it.icon}"></i></span>
                <span class="qa-lb"></span>
            </button>`).join('') || '<p class="qa-empty">Menu tidak ditemukan</p>';
        grid.querySelectorAll('.qa-lb').forEach((n, i) => { n.textContent = items[i].label; });
        this._measure();
    },

    // Tandai item di luar 2 baris pertama & tampilkan/sembunyikan tombol "Lainnya"
    _measure() {
        const grid = document.getElementById('qa-grid');
        const more = document.getElementById('qa-more');
        if (!grid || !more) return;
        const searching = !!this._query.trim();
        const cols = (getComputedStyle(grid).gridTemplateColumns || '').split(' ').filter(Boolean).length || 4;
        const cut = cols * 2;
        grid.querySelectorAll('.qa-item').forEach((el, i) => {
            el.classList.toggle('qa-extra', i >= cut);
            el.style.setProperty('--j', Math.max(0, i - cut));
        });
        const hasMore = !searching && grid.querySelectorAll('.qa-item').length > cut;
        more.style.display = hasMore ? 'flex' : 'none';
        if (searching || !hasMore) {
            grid.classList.add('qa-all');
            grid.classList.remove('open');
        } else {
            grid.classList.remove('qa-all');
            if (this._open) { grid.style.setProperty('--qa-full', grid.scrollHeight + 'px'); grid.classList.add('open'); }
        }
        more.classList.toggle('open', this._open);
        more.querySelector('span').textContent = this._open ? 'Sembunyikan' : 'Lainnya';
    },

    _toggle() {
        const grid = document.getElementById('qa-grid');
        if (!grid) return;
        this._open = !this._open;
        if (this._open) grid.style.setProperty('--qa-full', grid.scrollHeight + 'px');
        grid.classList.toggle('open', this._open);
        this._measure();
    },

    init() {
        const grid = document.getElementById('qa-grid');
        if (!grid) return;
        this.render();
        grid.addEventListener('click', (e) => {
            const b = e.target.closest('.qa-item');
            if (!b) return;
            const it = (this._items || [])[Number(b.dataset.idx)];
            if (!it) return;
            if (it.external && it.href) window.open(it.href, '_blank', 'noopener');
            else if (it.page) router.navigate(it.page);
        });
        const more = document.getElementById('qa-more');
        if (more) more.addEventListener('click', () => this._toggle());
        const search = document.getElementById('qa-search');
        if (search) search.addEventListener('input', () => { this._query = search.value; this.render(); });
        // Menu sidebar bisa berubah (role/hak akses/Mode Karyawan) -> render ulang
        const nav = document.getElementById('employee-menu');
        if (nav && window.MutationObserver) {
            new MutationObserver(() => this.render()).observe(nav, { attributes: true, attributeFilter: ['class'], subtree: true });
        }
        // Jumlah kolom berubah saat ukuran kartu berubah (rotasi HP, dashboard baru terlihat, dll)
        if (window.ResizeObserver) new ResizeObserver(() => this._measure()).observe(grid);
    }
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => quickActions.init());
else quickActions.init();

// [TAMBAHAN 2026-12-22] Scroll reveal kartu Dashboard karyawan, serta halaman Absensi & Profil di HP (gaya di dashboard-modern.css, kelas .taa-reveal).
// Kartu yang sudah terlihat saat halaman dibuka langsung tampil; yang di bawah layar muncul begitu di-scroll sampai.
(function () {
    if (!('IntersectionObserver' in window)) return;
    const SELECTOR = [
        '#page-dashboard .dashboard-grid > .dashboard-card',
        '#page-absensi .absensi-grid > *',
        '#page-absensi .history-card',
        '#page-absensi #attendance-history > tr', // tiap baris riwayat muncul saat di-scroll
        '#pf-view-content > .pf-menu-head',
        '#pf-view-content > .pf-menu-group'
    ].join(', ');
    // Kontainer yang isinya bisa dirender ulang oleh skrip lain.
    const KONTAINER = ['#page-dashboard .dashboard-grid', '#page-absensi .absensi-grid', '#page-absensi #attendance-history', '#pf-view-content'];
    const io = new IntersectionObserver((entries) => {
        const masuk = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left);
        masuk.forEach((e, i) => {
            const el = e.target;
            io.unobserve(el);
            el.style.transitionDelay = Math.min(i, 3) * 90 + 'ms';
            requestAnimationFrame(() => {
                el.classList.add('taa-in');
                // Hapus jeda setelah selesai supaya transisi bawaan kartu (mis. hover) tidak ikut tertunda.
                setTimeout(() => { el.style.transitionDelay = ''; }, 900 + i * 90);
            });
        });
    }, { threshold: 0, rootMargin: '0px 0px -6% 0px' }); // 0: kartu yang lebih tinggi dari layar tetap terdeteksi
    const pasang = () => {
        document.querySelectorAll(SELECTOR).forEach(el => {
            if (el.dataset.taaRevealed) return;
            el.dataset.taaRevealed = '1';
            el.classList.add('taa-reveal');
            io.observe(el);
        });
    };
    // Saat berpindah menu, kartu di halaman yang ditinggalkan dikembalikan ke keadaan awal (tersembunyi) supaya
    // efek muncul lagi begitu halaman itu dibuka kembali. Dilakukan saat halaman sudah disembunyikan, jadi tidak terlihat.
    const ulangi = (page) => {
        page.querySelectorAll(SELECTOR).forEach(el => {
            if (!el.dataset.taaRevealed) return;
            el.classList.remove('taa-in');
            el.classList.add('taa-reveal');
            el.style.transitionDelay = '';
            io.observe(el);
        });
    };
    const pantauHalaman = () => {
        ['page-dashboard', 'page-absensi', 'page-profile'].forEach(id => {
            const page = document.getElementById(id);
            if (!page) return;
            new MutationObserver(() => { if (!page.classList.contains('active')) ulangi(page); })
                .observe(page, { attributes: true, attributeFilter: ['class'] });
        });
    };
    const mulai = () => {
        pasang();
        pantauHalaman();
        KONTAINER.forEach(sel => {
            const el = document.querySelector(sel);
            if (el) new MutationObserver(pasang).observe(el, { childList: true });
        });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mulai);
    else mulai();
})();

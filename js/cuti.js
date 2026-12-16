/**
 * Portal Karyawan - Cuti/Leave
 * Leave request functionality
 */

const cuti = {
    leaves: [],
    leaveBalance: 12,
    filterStatus: '',

    // [TAMBAHAN] "Rincian Peraturan Cuti" - link PDF-nya ditaruh di satu
    // tempat ini supaya gampang diganti nanti kalau isi peraturannya
    // pernah direvisi (tinggal ganti ID file-nya di sini saja).
    RINCIAN_PERATURAN_CUTI_FILE_ID: '1pKK7cu-2PgJna9EaRs50QBsLovWKO86H',

    showRincianPeraturan() {
        const iframe = document.getElementById('modal-rincian-cuti-iframe');
        const modal = document.getElementById('modal-rincian-cuti');
        if (!iframe || !modal) return;
        // src baru diisi SAAT modal dibuka (bukan langsung di HTML) supaya
        // PDF-nya tidak ikut dimuat diam-diam di background sebelum user
        // benar-benar klik tombolnya.
        iframe.src = `https://drive.google.com/file/d/${this.RINCIAN_PERATURAN_CUTI_FILE_ID}/preview`;
        // Pindahkan ke <body> supaya tampil DI ATAS modal Form Pengajuan Cuti
        // (modal form ditempel di <body>; modal ini aslinya ada di dalam
        // halaman sehingga terjebak di lapisan bawah).
        if (modal.parentNode !== document.body) document.body.appendChild(modal);
        modal.style.display = 'flex';
    },

    async init() {
        await this.loadLeaves();
        await this.loadLeaveBalance();
        this.initForm();
        // [TAMBAHAN] Paraf pemohon (opsional) - tercetak di bawah "Yang Memohon".
        if (window.paraf) paraf.mount('cuti-paraf-container', 'cuti-paraf', { title: 'Paraf Pemohon', hint: '(opsional)' });
        this.initFilters();
        this.renderLeaveList();
        this.updateStats();

        // Kalau user sedang dalam periode Cuti ATAU Izin yang sudah disetujui
        // (hari ini masuk rentang tanggalnya), kunci form pengajuan sampai
        // periode itu selesai - supaya tidak bisa mengajukan cuti/izin baru
        // yang tumpang tindih.
        this._checkActiveBlock();
    },

    // Cek apakah user sedang dalam periode Cuti/Izin yang sudah disetujui
    // penuh (status 'approved') dan MASIH BERLANGSUNG hari ini. Kalau ya,
    // form pengajuan cuti dikunci (lihat _toggleFormBlock) sampai periode
    // itu lewat. Dicek lintas jenis: sedang Izin pun tetap mengunci form
    // Cuti ini, bukan cuma sesama Cuti. (Cerminan logika di izin.js.)
    async _checkActiveBlock() {
        const currentUser = auth.getCurrentUser();
        const userId = currentUser?.employeeId || currentUser?.id;
        if (!userId) return; // sesi login hilang - jangan pakai ID cadangan
        const todayStr = (typeof dateTime !== 'undefined' && dateTime.getLocalDate)
            ? dateTime.getLocalDate()
            : new Date().toISOString().split('T')[0];

        let activeInfo = null;

        // 1) Cek riwayat Cuti milik sendiri (sudah dimuat di this.leaves)
        for (const rec of this.leaves) {
            if (rec.status !== 'approved') continue;
            if (rec.startDate && rec.endDate && rec.startDate <= todayStr && todayStr <= rec.endDate) {
                activeInfo = { jenis: 'Cuti', typeLabel: rec.typeLabel || 'Cuti', sampai: rec.endDate };
                break;
            }
        }

        // 2) Kalau belum ketemu, cek juga riwayat Izin (request terpisah,
        //    karena halaman ini tidak memuat data Izin secara default)
        if (!activeInfo) {
            try {
                const izinRes = await api.getIzin(userId);
                const izinList = (izinRes && izinRes.data) || [];
                for (const rec of izinList) {
                    if (rec.status !== 'approved') continue;
                    const { start, end } = this._getIzinRange(rec);
                    if (start && end && start <= todayStr && todayStr <= end) {
                        activeInfo = { jenis: 'Izin', typeLabel: rec.typeLabel || 'Izin', sampai: end };
                        break;
                    }
                }
            } catch (e) {
                // Gagal ambil data Izin (mis. offline) - jangan sampai
                // mengunci form karena error jaringan, biarkan tetap terbuka.
                console.error('Gagal cek status Izin aktif:', e);
            }
        }

        this._toggleFormBlock(activeInfo);
    },

    // Sama seperti di izin.js: tipe 'izin_harian' punya field date+dateEnd
    // eksplisit, tipe lain (sick/keluar_kantor/dll) cuma punya
    // date+duration(hari) - hitung tanggal selesainya dari situ.
    _getIzinRange(rec) {
        const start = rec.date;
        let end = rec.dateEnd;
        if (!end && start) {
            const durasi = parseInt(rec.duration, 10) || 1;
            const d = new Date(start);
            d.setDate(d.getDate() + durasi - 1);
            end = d.toISOString().split('T')[0];
        }
        return { start, end };
    },

    // Tampilkan/sembunyikan form Pengajuan Cuti berdasarkan hasil
    // _checkActiveBlock(). activeInfo null berarti tidak sedang Cuti/Izin -
    // form tetap terbuka seperti biasa.
    _toggleFormBlock(activeInfo) {
        const form    = document.getElementById('cuti-form');
        const blocked = document.getElementById('cuti-form-blocked');
        if (!form || !blocked) return;

        if (activeInfo) {
            form.style.display = 'none';
            blocked.style.display = 'block';
            const msgEl = document.getElementById('cuti-form-blocked-msg');
            if (msgEl) {
                const sampaiFormatted = (typeof dateTime !== 'undefined' && dateTime.formatDate)
                    ? dateTime.formatDate(new Date(activeInfo.sampai), 'short')
                    : activeInfo.sampai;
                msgEl.textContent = `Anda sedang ${activeInfo.jenis} (${activeInfo.typeLabel}) sampai ${sampaiFormatted}. Pengajuan baru bisa dilakukan setelah periode ini selesai.`;
            }
        } else {
            form.style.display = '';
            blocked.style.display = 'none';
        }
    },

    async loadLeaves() {
        const currentUser = auth.getCurrentUser();
        // Admin dual-role (mis. M. Azemi = Admin sekaligus Asmen Kepegawaian)
        // login dengan id dari tabel Users, sedangkan seluruh logika approval
        // mencari data pemohon dari tabel Employees berdasarkan userId - pakai
        // employeeId (kalau ada) supaya konsisten.
        const userId = currentUser?.employeeId || currentUser?.id;
        if (!userId) return; // sesi login hilang - jangan pakai ID cadangan
        try {
            // PENTING: ini riwayat MILIK SENDIRI di halaman "Request Cuti", jadi harus
            // selalu getLeaves(userId) - jangan pakai isApprover() di sini, karena kalau
            // yang login Manajer/Asmen/Direktur, mereka akan lihat cuti SEMUA orang
            // tercampur di riwayat pribadinya sendiri (bukan cuma miliknya).
            const result = await api.getLeaves(userId);
            this.leaves = result.data || [];
        } catch (error) {
            console.error('Error loading leaves:', error);
            this.leaves = storage.get('leaves', []);
        }
    },

    // Sisa Cuti Tahunan dihitung di BACKEND (bukan localStorage lagi) - supaya
    // benar-benar berkurang begitu diajukan, tidak bisa diakali, sinkron di
    // semua device, dan otomatis reset tiap tahun (lihat Leave.gs).
    async loadLeaveBalance() {
        const currentUser = auth.getCurrentUser();
        const userId = currentUser?.employeeId || currentUser?.id;
        if (!userId) return; // sesi login hilang - jangan pakai ID cadangan
        try {
            const result = await api.getLeaveBalance(userId);
            this.leaveBalance = result.data ? result.data.sisa : 12;
            // Admin bisa menonaktifkan Cuti Tahunan per karyawan (toggle di
            // Edit Karyawan > Kekaryawanan). Tidak ada field = aktif.
            this.cutiTahunanAktif = !(result.data && result.data.cutiTahunanAktif === false);
        } catch (error) {
            console.error('Error loading leave balance:', error);
            this.leaveBalance = 12;
        }
        this.updateBalanceDisplay();
        this._applyCutiTahunanState();
    },

    // Jenis "Cuti Tahunan" di dropdown dinonaktifkan (abu-abu, tidak bisa
    // dipilih) kalau Admin mematikan Cuti Tahunan untuk karyawan ini.
    cutiTahunanAktif: true,
    _applyCutiTahunanState() {
        const typeSelect = document.getElementById('leave-type');
        if (!typeSelect) return;
        const opt = typeSelect.querySelector('option[value="annual"]');
        if (!opt) return;
        const aktif = this.cutiTahunanAktif !== false;
        opt.disabled = !aktif;
        opt.textContent = aktif ? 'Cuti Tahunan' : 'Cuti Tahunan (tidak bisa dipilih)';
        opt.style.color = aktif ? '' : '#9ca3af';
        // Kalau sebelumnya sempat terpilih, kosongkan & jalankan ulang
        // listener change (hint sisa cuti, label lampiran).
        if (!aktif && typeSelect.value === 'annual') {
            typeSelect.value = '';
            typeSelect.dispatchEvent(new Event('change'));
        }
    },

    initForm() {
        // PENTING: halaman Cuti tidak di-render ulang setiap kali dibuka (router hanya
        // toggle class 'active'), jadi elemen form-nya sama terus. Kalau listener
        // dipasang lagi setiap initForm() dipanggil, submit form akan memicu
        // handleSubmit() berkali-kali -> data cuti & notifikasi tercipta ganda.
        // Guard dengan flag supaya listener hanya dipasang sekali.
        const form = document.getElementById('cuti-form');
        if (form && !this._formListenerAttached) {
            form.addEventListener('submit', (e) => this.handleSubmit(e));
            this._formListenerAttached = true;
        }

        // Auto-calculate duration when dates change (masih bisa diedit manual oleh user)
        const startDate = document.getElementById('leave-start');
        const endDate = document.getElementById('leave-end');
        const duration = document.getElementById('leave-duration');

        const calculateDuration = async () => {
            if (!startDate.value || !endDate.value) return;

            // SEBELUMNYA cuma selisih tanggal kalender mentah (+1) - tidak
            // mengecualikan Sabtu/Minggu/tanggal merah nasional sama sekali,
            // jadi rentang "12-18 Agustus" tampil "7 hari" walau yang
            // benar-benar dipotong dari kuota nanti cuma hari kerjanya saja.
            // Sekarang minta backend hitung yang sebenarnya (lihat
            // previewLeaveDuration() di Leave.gs - pakai kalender hari libur
            // nasional resmi Google, otomatis kecualikan Sabtu/Minggu/
            // tanggal merah) supaya angka yang tampil di sini SAMA PERSIS
            // dengan yang nanti benar-benar tersimpan saat submit.
            try {
                // userId dikirim supaya server tahu shift karyawan (Jaga Malam:
                // Sabtu ikut dihitung) - hasilnya sama dengan saat submit.
                const cu = auth.getCurrentUser();
                const result = await api.previewLeaveDuration(startDate.value, endDate.value, cu?.employeeId || cu?.id);
                if (result.success) {
                    duration.value = `${result.data.duration} hari`;
                    return;
                }
            } catch (e) {
                console.error('Gagal ambil preview durasi cuti dari server:', e);
            }

            // Fallback kalau backend tidak aktif/gagal dihubungi - selisih
            // kalender mentah (TIDAK mengecualikan Sabtu/Minggu/tanggal
            // merah, cuma supaya form tidak kosong sama sekali). Angka
            // final yang sebenarnya tetap dihitung ulang otomatis oleh
            // server saat submit, terlepas dari apa yang tampil di sini.
            const start = new Date(startDate.value);
            const end = new Date(endDate.value);
            const diffTime = end - start;
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
            duration.value = diffDays > 0 ? `${diffDays} hari` : '0 hari';
        };

        if (startDate && endDate && !this._dateListenerAttached) {
            startDate.addEventListener('change', calculateDuration);
            endDate.addEventListener('change', calculateDuration);
            this._dateListenerAttached = true;
        }

        // Sisa cuti hanya berlaku untuk Cuti Tahunan
        const typeSelect = document.getElementById('leave-type');
        const balanceHint = document.getElementById('leave-balance-hint');
        if (typeSelect && balanceHint && !this._typeListenerAttached) {
            typeSelect.addEventListener('change', () => {
                balanceHint.style.display = typeSelect.value === 'annual' ? 'block' : 'none';
            });
            this._typeListenerAttached = true;
        }

        // NOTE: dropdown "Pilih Asmen" di form ini sudah DIHAPUS - Asmen
        // penyetuju sekarang diatur Admin per-karyawan lewat Edit Karyawan
        // > tab Kekaryawanan (field asmenPenyetujuId), backend mengambilnya
        // otomatis di submitLeaveData (Leave.gs). Alur approval-nya sendiri
        // (asmen -> manajer -> direktur) TIDAK berubah.

        // [TAMBAHAN] Lampiran pengajuan cuti (PDF/JPG/PNG, maks 1MB).
        this._initLampiran();
    },

    // ========== [TAMBAHAN] LAMPIRAN PENGAJUAN CUTI ==========
    // Wajib untuk semua jenis cuti KECUALI Cuti Tahunan (opsional). Pola UI
    // sama dengan lampiran Surat Keterangan di menu Izin/Sakit (izin.js),
    // bedanya batas ukuran 1MB dan berkas dikirim SEKALIGUS bersama
    // pengajuan (submitLeave) supaya backend bisa menolak pengajuan yang
    // lampirannya tidak lengkap - tidak ada pengajuan "menggantung" tanpa
    // lampiran kalau upload gagal di tengah jalan.
    LAMPIRAN_MAX_BYTES: 500 * 1024, // 500 KB (gambar lebih besar dikecilkan otomatis, lihat berkasUpload.fit)
    currentLampiran: null,

    _initLampiran() {
        if (this._lampiranListenerAttached) return;
        const box = document.getElementById('cuti-file-upload');
        const input = document.getElementById('cuti-document');
        const removeBtn = document.getElementById('cuti-btn-remove-file');
        const typeSelect = document.getElementById('leave-type');
        if (!box || !input) return;

        box.addEventListener('click', (e) => {
            // Klik tombol hapus jangan ikut membuka dialog pilih berkas
            if (e.target.closest('#cuti-btn-remove-file')) return;
            if (this.currentLampiran) return;
            input.click();
        });
        box.addEventListener('dragover', (e) => {
            e.preventDefault();
            box.classList.add('dragover');
        });
        box.addEventListener('dragleave', () => box.classList.remove('dragover'));
        box.addEventListener('drop', (e) => {
            e.preventDefault();
            box.classList.remove('dragover');
            if (e.dataTransfer.files.length) this.handleLampiran(e.dataTransfer.files[0]);
        });
        input.addEventListener('change', (e) => {
            if (e.target.files.length) this.handleLampiran(e.target.files[0]);
        });
        if (removeBtn) {
            removeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.removeLampiran();
            });
        }
        if (typeSelect) {
            typeSelect.addEventListener('change', () => this._updateLampiranLabel());
        }
        this._updateLampiranLabel();
        this._lampiranListenerAttached = true;
    },

    // Label "(Opsional)" untuk Cuti Tahunan, "(Wajib)" untuk jenis lainnya
    _updateLampiranLabel() {
        const label = document.getElementById('cuti-file-req');
        const typeSelect = document.getElementById('leave-type');
        if (!label || !typeSelect) return;
        if (typeSelect.value === 'annual') {
            label.textContent = '(Opsional)';
        } else if (typeSelect.value) {
            label.textContent = '(Wajib)';
        } else {
            label.textContent = '(Wajib, kecuali Cuti Tahunan)';
        }
    },

    _resolveLampiranMime(file) {
        let mime = (file.type || '').toLowerCase();
        if (mime === 'image/jpg') mime = 'image/jpeg';
        if (!mime) {
            const ext = (file.name.split('.').pop() || '').toLowerCase();
            mime = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }[ext] || '';
        }
        return mime;
    },

    async handleLampiran(file) {
        const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png'];

        if (!allowedTypes.includes(this._resolveLampiranMime(file))) {
            toast.error('Format file tidak didukung. Gunakan PDF, JPG, atau PNG');
            this._resetLampiranInput();
            return;
        }
        // Maksimum 500 KB: gambar dikecilkan otomatis, PDF yang lebih besar ditolak.
        file = await berkasUpload.fit(file, this.LAMPIRAN_MAX_BYTES);
        if (!file) { this._resetLampiranInput(); return; }

        this.currentLampiran = file;

        const uploadArea = document.getElementById('cuti-upload-area');
        const filePreview = document.getElementById('cuti-file-preview');
        const filename = filePreview?.querySelector('.filename');
        if (uploadArea) uploadArea.style.display = 'none';
        if (filePreview) filePreview.style.display = 'flex';
        if (filename) filename.textContent = file.name;
    },

    _resetLampiranInput() {
        const input = document.getElementById('cuti-document');
        if (input) input.value = '';
    },

    removeLampiran() {
        this.currentLampiran = null;
        const uploadArea = document.getElementById('cuti-upload-area');
        const filePreview = document.getElementById('cuti-file-preview');
        if (uploadArea) uploadArea.style.display = 'block';
        if (filePreview) filePreview.style.display = 'none';
        this._resetLampiranInput();
    },

    _readFileAsBase64(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(String(e.target.result).split(',')[1] || '');
            reader.onerror = () => reject(new Error('Gagal membaca berkas lampiran'));
            reader.readAsDataURL(file);
        });
    },

    // Blok tampilan lampiran cuti untuk modal approval (Asmen/Manajer/
    // Direktur). Cuti Tahunan / data lama yang memang tanpa lampiran
    // menampilkan keterangan "Tidak ada lampiran".
    _renderLampiranCutiHtml(item) {
        const label = '<div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.02em;margin-bottom:6px;">Lampiran</div>';
        if (item.fileUrl) {
            return `
            <div style="margin-top:14px;">
                ${label}
                <a href="${item.fileUrl}" target="_blank" rel="noopener" style="display:flex;align-items:center;gap:10px;background:var(--color-gray-50);border-radius:10px;padding:12px 14px;text-decoration:none;color:var(--color-primary);font-size:0.88rem;font-weight:600;">
                    <i class="fas fa-file-pdf" style="font-size:1.1rem;"></i>
                    Lihat Lampiran yang Disertakan
                    <i class="fas fa-external-link-alt" style="margin-left:auto;font-size:0.75rem;"></i>
                </a>
            </div>`;
        }
        return `
            <div style="margin-top:14px;">
                ${label}
                <div style="display:flex;align-items:center;gap:8px;background:var(--color-gray-50);color:var(--text-muted);border-radius:10px;padding:12px 14px;font-size:0.85rem;">
                    <i class="fas fa-paperclip"></i> Tidak ada lampiran
                </div>
            </div>`;
    },

    // Tampilkan & isi dropdown "Pilih Asmen" kalau user yang login role-nya
    // staff — sama seperti alur Surat Permohonan Izin (izin.js).
    async _setupAsmenDropdown() {
        const user = auth.getCurrentUser();
        const group = document.getElementById('cuti-asmen-group');
        const select = document.getElementById('cuti-asmen');
        if (!group || !select) return;

        if (!user || user.role !== 'staff') {
            group.style.display = 'none';
            select.required = false;
            return;
        }

        group.style.display = 'block';
        select.required = true;

        try {
            const result = await api.getAsmenByBagian(user.bagian);
            const list = result.data || [];
            select.innerHTML = list.length
                ? '<option value="">Pilih Asmen...</option>' +
                  list.map(a => `<option value="${a.id}">${a.nama}</option>`).join('')
                : '<option value="">Tidak ada Asmen untuk bagian ini</option>';
        } catch (error) {
            console.error('Gagal memuat daftar Asmen:', error);
            select.innerHTML = '<option value="">Gagal memuat daftar Asmen</option>';
        }
    },

    async handleSubmit(e) {
        e.preventDefault();

        // Cegah pengajuan dobel kalau tombol Ajukan Cuti diklik berkali-
        // kali dengan cepat - sama polanya dengan submitIzinForm() di
        // izin.js. Sebelumnya form ini TIDAK punya guard sama sekali,
        // jadi klik ganda benar-benar bisa membuat 2 pengajuan cuti
        // identik tersimpan.
        if (this.isSubmitting) return;
        this.isSubmitting = true;

        const submitBtn = e.target.querySelector('button[type="submit"]');
        const submitBtnOriginalHtml = submitBtn ? submitBtn.innerHTML : '';
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Mengirim...</span>';
        }

        try {

        const type = document.getElementById('leave-type');
        const startDate = document.getElementById('leave-start');
        const endDate = document.getElementById('leave-end');
        const reason = document.getElementById('leave-reason');
        const durationInput = document.getElementById('leave-duration');
        const address = document.getElementById('leave-address');
        const phone = document.getElementById('leave-phone');

        if (!type.value || !startDate.value || !endDate.value || !reason.value) {
            toast.error('Semua field harus diisi!');
            return;
        }

        // Durasi: pakai selisih tanggal, kecuali user sudah mengisi manual berbeda
        const start = new Date(startDate.value);
        const end = new Date(endDate.value);
        const calculatedDays = Math.ceil((end - start) / (1000 * 60 * 60 * 24)) + 1;

        const manualDays = parseInt((durationInput.value || '').replace(/[^0-9]/g, ''), 10);
        const diffDays = (durationInput.value && !isNaN(manualDays) && manualDays > 0)
            ? manualDays
            : calculatedDays;

        if (diffDays <= 0) {
            toast.error('Tanggal selesai harus setelah tanggal mulai!');
            return;
        }

        // Sisa cuti hanya berlaku untuk Cuti Tahunan. Ini cuma pre-check di
        // frontend untuk UX cepat - validasi final & anti-akal-akalan tetap
        // di backend (submitLeaveData di Leave.gs).
        if (type.value === 'annual') {
            if (this.cutiTahunanAktif === false) {
                toast.error('Cuti Tahunan Anda sedang dinonaktifkan oleh Admin.');
                return;
            }
            if (this.leaveBalance <= 0) {
                toast.error('Kuota Cuti Tahunan Anda tahun ini sudah habis!');
                return;
            }
            if (diffDays > this.leaveBalance) {
                toast.error(`Sisa Cuti Tahunan Anda cuma ${this.leaveBalance} hari!`);
                return;
            }
        }

        // [TAMBAHAN] Lampiran WAJIB untuk semua jenis cuti kecuali Cuti
        // Tahunan. Ini pre-check UX saja - validasi final ada di backend
        // (submitLeaveData di Leave.gs).
        if (type.value !== 'annual' && !this.currentLampiran) {
            toast.error('Lampiran wajib disertakan untuk jenis cuti ini (PDF/JPG/PNG, maks 1MB)!');
            return;
        }

        const typeLabels = {
            annual: 'Cuti Tahunan',
            important: 'Cuti Alasan Penting',
            sick: 'Cuti Sakit',
            besar: 'Cuti Besar',
            maternity: 'Cuti Bersalin',
            other: 'Keterangan Lain-lain'
        };

        const currentUser = auth.getCurrentUser();
        if (!(currentUser?.employeeId || currentUser?.id)) { toast.error('Sesi Anda sudah berakhir. Silakan login ulang.'); if (typeof auth.showLogin === 'function') auth.showLogin(); return; }

        // NOTE: dulu di sini ada validasi "wajib pilih Asmen penyetuju" -
        // sekarang tidak perlu lagi karena Asmen sudah diatur Admin per-
        // karyawan (lihat Edit Karyawan > Kekaryawanan), backend yang
        // otomatis mengambilnya (Leave.gs > submitLeaveData).

        const leaveData = {
            // Admin dual-role (mis. M. Azemi) pakai employeeId, karyawan biasa pakai id
            userId: currentUser.employeeId || currentUser.id,
            type: type.value,
            typeLabel: typeLabels[type.value],
            startDate: startDate.value,
            endDate: endDate.value,
            duration: diffDays,
            reason: reason.value,
            address: address?.value || '',
            phone: phone?.value || ''
        };

        // [TAMBAHAN] Paraf + tanggal paraf pemohon (opsional)
        const parafPemohon = window.paraf ? paraf.getValue('cuti-paraf') : null;
        if (parafPemohon) {
            leaveData.applicantParaf = parafPemohon.path;
            leaveData.applicantParafDate = parafPemohon.date;
        }

        // [TAMBAHAN] Sertakan lampiran (base64) dalam pengajuan yang sama
        if (this.currentLampiran) {
            try {
                leaveData.lampiranBase64 = await this._readFileAsBase64(this.currentLampiran);
                leaveData.lampiranMime = this._resolveLampiranMime(this.currentLampiran);
                leaveData.lampiranName = this.currentLampiran.name;
            } catch (err) {
                console.error('Gagal membaca lampiran cuti:', err);
                toast.error('Gagal membaca berkas lampiran. Silakan pilih ulang file.');
                return;
            }
        }

        try {
            const result = await api.submitLeave(leaveData);
            if (result.success) {
                this.leaves.unshift(result.data);
                this._histMonth = (result.data.startDate || '').substring(0, 7) || this._histMonth; // tampilkan bulan pengajuan baru
                // Kuota Cuti Tahunan baru berkurang setelah disetujui FINAL oleh
                // Direktur (status 'approved'), jadi sengaja tidak dikurangi di sini
                // saat submit - lihat _hitungSisaCutiTahunan() di Leave.gs.
                toast.success('Pengajuan cuti berhasil dikirim!');
                if (window.formModal) formModal.close('cuti', true); // tutup modal form, tampilkan riwayat
            } else if (result.code === 'perlu_tukar_jadwal') {
                // Operator/SATPAM/TRD: wajib Tukar Jadwal Harian (disetujui) dulu - isian form dibiarkan.
                tukarJadwalPrompt.tampil(result.error);
                return;
            } else {
                toast.error(result.error || 'Gagal mengajukan cuti');
            }
        } catch (error) {
            console.error('Error submitting leave:', error);
            toast.error('Terjadi kesalahan');
        }

        // Reset form
        e.target.reset();
        if (window.paraf) paraf.reset('cuti-paraf');
        document.getElementById('leave-duration').value = '';
        const balanceHint = document.getElementById('leave-balance-hint');
        if (balanceHint) balanceHint.style.display = 'none';
        this.removeLampiran();
        this._updateLampiranLabel();

        this.renderLeaveList();
        this.updateStats();

        } finally {
            this.isSubmitting = false;
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = submitBtnOriginalHtml;
            }
        }
    },

    initFilters() {
        const statusFilter = document.querySelector('.cuti-history-card .select-filter');
        if (statusFilter) {
            statusFilter.addEventListener('change', (e) => {
                this.filterStatus = e.target.value === 'Semua Status' ? '' : e.target.value.toLowerCase();
                this.renderLeaveList();
            });
        }
    },

    updateBalanceDisplay() {
        const balanceEl = document.querySelector('.balance-value');
        if (balanceEl) {
            balanceEl.textContent = this.leaveBalance;
        }
    },

    updateStats() {
        const pending = this.leaves.filter(l => l.status === 'pending').length;
        const approved = this.leaves.filter(l => l.status === 'approved').length;
        const rejected = this.leaves.filter(l => l.status === 'rejected').length;

        const statValues = document.querySelectorAll('.leave-stats .stat-value');
        if (statValues.length >= 3) {
            statValues[0].textContent = pending;
            statValues[1].textContent = approved;
            statValues[2].textContent = rejected;
        }
    },

    // [TAMBAHAN] Filter bulan & tahun untuk riwayat milik sendiri (pola sama
    // dengan Riwayat Absensi): daftar bulan diambil dari data yang ada + bulan
    // berjalan, default bulan berjalan, plus opsi "Semua Bulan".
    _syncHistoryMonthFilter() {
        const select = document.getElementById('cuti-history-month');
        if (!select) return;
        const monthNames = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        const months = [...new Set((this.leaves || []).map(r => (r.startDate || (r.appliedAt || '')).substring(0, 7)).filter(Boolean))];
        months.sort().reverse();
        const todayYM = (typeof dateTime !== 'undefined' && dateTime.getLocalDate) ? dateTime.getLocalDate().substring(0, 7) : '';
        if (todayYM && !months.includes(todayYM)) months.unshift(todayYM);

        if (this._histMonth === undefined) this._histMonth = todayYM || months[0] || '';
        if (this._histMonth && !months.includes(this._histMonth)) this._histMonth = todayYM || months[0] || '';

        select.innerHTML = '<option value="">Semua Bulan</option>' + months.map(ym => {
            const [y, m] = ym.split('-');
            return `<option value="${ym}">${monthNames[parseInt(m) - 1]} ${y}</option>`;
        }).join('');
        select.value = this._histMonth;

        if (!select._historyFilterBound) {
            select.addEventListener('change', () => { this._histMonth = select.value; this.renderLeaveList(); });
            select._historyFilterBound = true;
        }
    },

    renderLeaveList() {
        const list = document.getElementById('leave-list');
        if (!list) return;
        this._syncHistoryMonthFilter();

        // Dipakai _getDetailedStatusLabel() di bawah - status "Menunggu"
        // sekarang butuh tahu role & bagian PEMOHON (di kartu ini, si
        // pemohon adalah user yang sedang login sendiri) supaya bisa
        // ditampilkan lebih spesifik ("Menunggu Asmen"/"Menunggu Manajer"
        // dst, bukan cuma "Menunggu" polos).
        const currentUser = auth.getCurrentUser();

        // Filter leaves
        let filteredLeaves = this.leaves.filter(l => {
            if (this._histMonth && !(l.startDate || l.appliedAt || '').startsWith(this._histMonth)) return false;
            if (!this.filterStatus) return true;
            if (this.filterStatus === 'menunggu') return l.status === 'pending';
            if (this.filterStatus === 'disetujui') return l.status === 'approved';
            if (this.filterStatus === 'ditolak') return l.status === 'rejected';
            return true;
        });

        if (filteredLeaves.length === 0) {
            list.innerHTML = `
                <div class="empty-state" style="text-align: center; padding: var(--spacing-xl); color: var(--text-muted);">
                    <i class="fas fa-inbox" style="font-size: 3rem; margin-bottom: var(--spacing);"></i>
                    <p>${(this.filterStatus || this._histMonth) ? 'Tidak ada pengajuan yang sesuai' : 'Belum ada pengajuan cuti'}</p>
                </div>
            `;
            return;
        }

        // Sort by applied date descending. Fallback ke id (auto-increment di backend,
        // jadi id lebih besar = lebih baru) untuk kasus appliedAt kosong/tidak valid,
        // supaya urutan tetap benar walau data lama appliedAt-nya tidak tersimpan.
        const sortedLeaves = filteredLeaves.sort((a, b) => {
            const diff = new Date(b.appliedAt) - new Date(a.appliedAt);
            if (!isNaN(diff) && diff !== 0) return diff;
            return (Number(b.id) || 0) - (Number(a.id) || 0);
        });

        // Label & icon dihitung dari leave.type di sini (bukan field typeLabel dari
        // server), supaya tidak tergantung apakah kolom typeLabel tersimpan di sheet.
        const typeLabels = {
            annual: 'Cuti Tahunan',
            important: 'Cuti Alasan Penting',
            sick: 'Cuti Sakit',
            besar: 'Cuti Besar',
            maternity: 'Cuti Bersalin',
            other: 'Keterangan Lain-lain'
        };

        list.innerHTML = sortedLeaves.map(leave => {
            this._leaveCache = this._leaveCache || {};
            this._leaveCache[leave.id] = leave; // cache utk modal progress (showApprovalProgress)
            const start = new Date(leave.startDate);
            const end = new Date(leave.endDate);
            const startFormatted = dateTime.formatDate(start, 'short');
            const endFormatted = dateTime.formatDate(end, 'short');

            let dateDisplay = startFormatted;
            if (leave.startDate !== leave.endDate) {
                dateDisplay = `${startFormatted} - ${endFormatted}`;
            }

            const icons = {
                annual: 'fa-umbrella-beach',
                important: 'fa-house-chimney',
                sick: 'fa-heartbeat',
                besar: 'fa-suitcase-rolling',
                maternity: 'fa-baby',
                other: 'fa-question-circle'
            };

            const typeLabel = leave.typeLabel || typeLabels[leave.type] || 'Cuti';

            return `
                <div class="leave-item">
                    <div class="leave-icon">
                        <i class="fas ${icons[leave.type] || 'fa-calendar'}"></i>
                    </div>
                    <div class="leave-content">
                        <div class="leave-header">
                            <h4 class="leave-type">${typeLabel}</h4>
                            <span class="leave-status ${leave.status}" style="cursor:pointer;" onclick="cuti.showApprovalProgress(${leave.id})" title="Lihat progress persetujuan">
                                ${this._getDetailedStatusLabel(leave, currentUser)} <i class="fas fa-chevron-right" style="font-size:0.7em;margin-left:4px;"></i>
                            </span>
                        </div>
                        <div class="leave-details">
                            <span class="leave-date">
                                <i class="fas fa-calendar"></i>
                                ${dateDisplay} (${leave.duration} hari)
                            </span>
                        </div>
                        <p class="leave-reason">${leave.reason}</p>
                        ${leave.fileUrl ? `
                            <div style="margin-top:8px;">
                                <a href="${leave.fileUrl}" target="_blank" rel="noopener" class="btn-small btn-outline" style="text-decoration:none;">
                                    <i class="fas fa-paperclip"></i> Lihat Lampiran
                                </a>
                            </div>
                        ` : ''}
                        ${leave.directorNote ? `
                            <div style="margin-top:8px;padding:8px 12px;border-radius:8px;background:rgba(59,130,246,0.08);border-left:3px solid var(--color-primary);font-size:var(--font-size-sm);color:var(--text-secondary);">
                                <i class="fas fa-comment-dots" style="margin-right:6px;"></i>
                                <strong>Catatan Direktur:</strong><div class="rn-view rn-card-note">${richNote.view(leave.directorNote)}</div>
                            </div>
                        ` : ''}
                        ${leave.status === 'cancelled' && leave.cancelledNote ? `
                            <div style="margin-top:8px;padding:8px 12px;border-radius:8px;background:rgba(107,114,128,0.1);border-left:3px solid var(--text-muted,#6B7280);font-size:var(--font-size-sm);color:var(--text-secondary);">
                                <i class="fas fa-ban" style="margin-right:6px;"></i>
                                <strong>Alasan Pembatalan:</strong> ${leave.cancelledNote}
                            </div>
                        ` : ''}
                        ${leave.status === 'approved' && (leave.emailSent === false || leave.emailSent === 'false') ? `
                            <div style="margin-top:8px;padding:8px 12px;border-radius:8px;background:rgba(245,158,11,0.08);border-left:3px solid var(--color-warning);font-size:var(--font-size-sm);color:var(--text-secondary);">
                                <i class="fas fa-triangle-exclamation" style="color:var(--color-warning);margin-right:6px;"></i>
                                ${leave.emailError || 'Isi email supaya surat dikirimkan'}
                            </div>
                        ` : ''}
                        ${this.CANCELABLE_LEAVE_STATUSES.includes(leave.status) ? `
                            <div style="margin-top:8px;">
                                <button class="btn-small btn-outline" style="color:var(--color-danger,#EF4444);border-color:var(--color-danger,#EF4444);" onclick="cuti.cancelLeaveRequest(${leave.id})">
                                    <i class="fas fa-trash-alt"></i> Batalkan Pengajuan
                                </button>
                            </div>
                        ` : ''}
                        ${(leave.status !== 'cancelled' && leave.status !== 'rejected') ? `
                            <div style="margin-top:8px;">
                                <button class="btn-small btn-outline" onclick="printLetters.openCuti(${leave.id})">
                                    <i class="fas fa-print"></i> Cetak Surat Cuti
                                </button>
                            </div>
                        ` : ''}
                    </div>
                </div>
            `;
        }).join('');
    },

    // Tahap-tahap status yang MASIH BOLEH dibatalkan sendiri oleh pemohon -
    // yaitu selama belum final/belum ada email surat yang terkirim (lihat
    // CANCELABLE_LEAVE_STATUSES di cancelLeaveData(), Leave.gs). Begitu sudah
    // 'approved', 'rejected', atau 'ditunda', tombol Batalkan tidak lagi
    // ditampilkan.
    CANCELABLE_LEAVE_STATUSES: ['pending', 'asmen_approved', 'manajer_bidang_approved', 'manajer_approved'],

    /**
     * Batalkan pengajuan cuti milik sendiri, selama belum final (lihat
     * CANCELABLE_LEAVE_STATUSES di atas). Alasan pembatalan WAJIB diisi -
     * dipakai backend (cancelLeaveData di Leave.gs) supaya tersimpan di
     * riwayat DAN diberi tahu ke Asmen/Manajer/Direktur yang gilirannya
     * lagi menunggu (lewat push notification), bukan cuma "hilang" begitu
     * saja. Baris TIDAK dihapus lagi - status-nya jadi 'cancelled' supaya
     * tetap muncul di Riwayat Pengajuan Cuti.
     */
    async cancelLeaveRequest(id) {
        const catatan = await confirmReasonModal.show({
            title: 'Batalkan Pengajuan Cuti',
            message: 'Pengajuan ini akan dibatalkan dan approver yang sedang menunggu akan diberi tahu alasannya.',
            placeholder: 'Contoh: salah tanggal, tidak jadi cuti, dobel pengajuan...',
            confirmText: 'Batalkan Pengajuan'
        });
        if (catatan === null) return; // user membatalkan lewat tombol Batal/klik luar/Esc

        try {
            const currentUser = auth.getCurrentUser();
            const userId = currentUser?.employeeId || currentUser?.id;
            if (!userId) { toast.error('Sesi Anda sudah berakhir. Silakan login ulang.'); if (typeof auth.showLogin === 'function') auth.showLogin(); return; }
            const result = await api.cancelLeave(id, userId, catatan);
            if (!result.success) {
                toast.error(result.error || 'Gagal membatalkan pengajuan cuti');
                return;
            }
            const idx = this.leaves.findIndex(l => String(l.id) === String(id));
            if (idx !== -1) this.leaves[idx] = Object.assign({}, this.leaves[idx], result.data);
            toast.success('Pengajuan cuti berhasil dibatalkan.');
            this.renderLeaveList();
            this.updateStats();
        } catch (error) {
            console.error('Error cancelling leave:', error);
            toast.error('Terjadi kesalahan saat membatalkan pengajuan.');
        }
    },

    getStatusLabel(status) {
        const labels = {
            pending: 'Menunggu',
            asmen_approved: 'Disetujui Asmen',
            manajer_bidang_approved: 'Disetujui Manajer Bidang',
            manajer_approved: 'Disetujui Manajer',
            manager_approved: 'Disetujui Manager',
            approved: 'Disetujui',
            ditunda: 'Ditunda',
            rejected: 'Ditolak',
            cancelled: 'Dibatalkan'
        };
        return labels[status] || status;
    },

    // Label status YANG SEBENARNYA sesuai tahap approval yang berlaku untuk
    // pengajuan Cuti ini - dipakai di SEMUA tempat yang menampilkan badge
    // status: Riwayat Pengajuan Cuti milik user sendiri, kartu Approval
    // (Asmen/Manajer/Direktur), dan kartu Riwayat approval. Mengikuti persis
    // alur berjenjang yang sama seperti Izin Harian (lihat Leave.gs -
    // approveLeaveData):
    //   - Selagi belum final -> "Menunggu <Asmen/Manajer .../Direktur>"
    //     (bukan cuma "Menunggu" polos seperti sebelumnya)
    //   - Begitu benar-benar final (status 'approved') -> "Disetujui oleh
    //     <nama approver terakhir>" (bukan lagi "Disetujui Asmen/Manajer"
    //     generik seperti sebelumnya)
    // Status lain (ditolak/ditunda) tetap pakai label generik dari getStatusLabel().
    _getDetailedStatusLabel(item, emp) {
        if (item.status === 'approved') {
            // Approver TERAKHIR yang sebenarnya menyelesaikan pengajuan ini -
            // SEJAK PERUBAHAN 2026-09-02, Manajer sudah final untuk pemohon
            // staff/asmen (Direktur cuma opsional meninjau, TIDAK mengisi
            // directorName kalau belum ditinjau), Cuti pemohon-Manajer tetap
            // berakhir di Direktur seperti biasa. Urutan prioritas di bawah
            // otomatis mengambil field yang benar-benar terisi paling
            // akhir/senior untuk kedua kasus itu.
            const nama = item.directorName || item.hrManagerName || item.managerName || item.asmenName || '';
            if (nama && this._isAdminProxy(nama)) return 'Disetujui atau diwakilkan oleh Admin';
            return nama ? `Disetujui oleh ${nama}` : this.getStatusLabel(item.status);
        }
        if (item.status !== 'pending' && item.status !== 'asmen_approved' && item.status !== 'manajer_bidang_approved') {
            // ditolak, ditunda, atau status lain yang tidak dikenal - tetap
            // label generik
            return this.getStatusLabel(item.status);
        }

        // [PERBAIKAN] Akun Admin dalam "Mode Karyawan": role tingkat atas = 'admin', sedangkan
        // role karyawannya yang sebenarnya (asmen/manajer/direktur) ada di employeeRole.
        // Tanpa ini Admin yang juga Asmen dianggap staff -> muncul tahap "Asmen" yang tidak ada.
        const pemohonRole = (emp?.role === 'admin' ? emp?.employeeRole : emp?.role) || 'staff';
        const bagian = emp?.bagian || '';
        const isPemohonHr = pemohonRole === 'asmen' && String(bagian).toUpperCase().trim() === 'UMUM DAN KEPEGAWAIAN';

        if (pemohonRole === 'manajer') return 'Menunggu Direktur';

        if (pemohonRole === 'staff') {
            if (item.status === 'pending')       return 'Menunggu Asmen';
            if (item.status === 'asmen_approved') return bagian ? `Menunggu Manajer ${bagian}` : 'Menunggu Manajer';
            return 'Menunggu Direktur'; // manajer_approved
        }

        if (pemohonRole === 'asmen') {
            if (isPemohonHr) {
                return item.status === 'pending' ? 'Menunggu Manajer Umum dan Kepegawaian' : 'Menunggu Direktur';
            }
            if (item.status === 'pending')                 return bagian ? `Menunggu Manajer ${bagian}` : 'Menunggu Manajer';
            if (item.status === 'manajer_bidang_approved') return 'Menunggu Manajer Umum dan Kepegawaian';
            return 'Menunggu Direktur'; // manajer_approved
        }

        return this.getStatusLabel(item.status);
    },

    /**
     * Bangun daftar TAHAPAN approval (stepper) untuk pengajuan Cuti -
     * mengikuti PERSIS 5 alur yang didokumentasikan di Leave.gs (atas
     * approveLeaveData). PENTING: beda dari Izin Harian - staff pemohon
     * Cuti (non-HR) TETAP lewat 2 tahap Manajer terpisah (Manajer Bidang
     * dulu, baru Manajer Umum & Kepegawaian), bukan cuma 1 tahap Manajer
     * seperti di Izin Harian. Return: array of
     * { key, label, name, at, note, state } - state 'done'/'current'/
     * 'upcoming'/'skipped' (skipped = surat sudah berhenti duluan karena
     * ditolak/ditunda Direktur).
     */
    _buildApprovalStages(item, emp) {
        // [PERBAIKAN] Akun Admin dalam "Mode Karyawan": role tingkat atas = 'admin', sedangkan
        // role karyawannya yang sebenarnya (asmen/manajer/direktur) ada di employeeRole.
        // Tanpa ini Admin yang juga Asmen dianggap staff -> muncul tahap "Asmen" yang tidak ada.
        const pemohonRole = (emp?.role === 'admin' ? emp?.employeeRole : emp?.role) || 'staff';
        const bagian = emp?.bagian || '';
        const isPemohonHr = String(bagian).toUpperCase().trim() === 'UMUM DAN KEPEGAWAIAN';
        const manajerLabel = bagian ? `Manajer ${bagian}` : 'Manajer Bidang';

        const stage = (key, label, nameField, atField, noteField) => ({
            key, label,
            name: item[nameField] || '',
            at: item[atField] || '',
            note: item[noteField] || ''
        });
        const ASMEN       = () => stage('asmen', 'Asmen', 'asmenName', 'asmenApprovedAt', 'asmenNote');
        const MANAJER      = (label) => stage('manajer', label || manajerLabel, 'managerName', 'managerApprovedAt', 'managerNote');
        const MANAJER_UMUM = () => stage('hrManajer', 'Manajer Umum dan Kepegawaian', 'hrManagerName', 'hrManagerApprovedAt', 'hrManagerNote');
        const DIREKTUR     = () => stage('direktur', 'Direktur', 'directorName', 'directorApprovedAt', 'directorNote');

        let order;
        if (pemohonRole === 'manajer') {
            // Kasus 5: Asmen & Manajer dilewati sama sekali.
            order = [DIREKTUR()];
        } else if (pemohonRole === 'asmen') {
            // Kasus 3/4: tahap Asmen dilewati (pemohon sendiri levelnya Asmen).
            order = isPemohonHr
                ? [MANAJER('Manajer Umum dan Kepegawaian'), DIREKTUR()]
                : [MANAJER(), MANAJER_UMUM(), DIREKTUR()];
        } else {
            // Kasus 1/2: staff - TETAP 2 tahap Manajer terpisah kalau bukan
            // dari bagian Umum & Kepegawaian (beda dari Izin Harian).
            order = isPemohonHr
                ? [ASMEN(), MANAJER('Manajer Umum dan Kepegawaian'), DIREKTUR()]
                : [ASMEN(), MANAJER(), MANAJER_UMUM(), DIREKTUR()];
        }

        const isStoppedEarly = item.status === 'rejected' || item.status === 'ditunda' || item.status === 'cancelled';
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

    // Format tanggal-jam ISO jadi "31 Agu 2026, 14.05" - dipakai stepper.
    _formatStageDateTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        const months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Ags','Sep','Okt','Nov','Des'];
        const jam = String(d.getHours()).padStart(2, '0');
        const menit = String(d.getMinutes()).padStart(2, '0');
        return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${jam}.${menit}`;
    },

    // Render HTML stepper vertikal dari _buildApprovalStages() - dipakai
    // modal "Progress Persetujuan" (lihat showApprovalProgress).
    _renderApprovalStepperHtml(item, emp) {
        const stages = this._buildApprovalStages(item, emp);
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
        if (item.status === 'rejected') {
            footerHtml = `<div class="approval-step-final rejected"><i class="fas fa-ban"></i> Pengajuan ini ditolak${this._isAdminProxy(item.rejectedBy) ? ' atau diwakilkan oleh Admin' : (item.rejectedByRole ? ' oleh ' + item.rejectedByRole : '')}${item.rejectedNote ? ': "' + richNote.plain(item.rejectedNote) + '"' : ''}</div>`;
        } else if (item.status === 'ditunda') {
            footerHtml = `<div class="approval-step-final postponed"><i class="fas fa-pause-circle"></i> ${this._isAdminProxy(item.directorName) ? 'Ditunda atau diwakilkan oleh Admin' : 'Ditunda oleh Direktur'}${item.tundaSampai ? ' sampai ' + item.tundaSampai : ''}${item.directorNote ? ': "' + richNote.plain(item.directorNote) + '"' : ''}</div>`;
        } else if (item.status === 'cancelled') {
            footerHtml = `<div class="approval-step-final cancelled"><i class="fas fa-ban"></i> Dibatalkan oleh pemohon${item.cancelledNote ? ': "' + item.cancelledNote + '"' : ''}</div>`;
        }
        return `<div class="approval-stepper">${stepsHtml}</div>${footerHtml}`;
    },

    // Buka modal "Progress Persetujuan" - dipakai dari klik badge status di
    // MANA PUN item Cuti ini ditampilkan (Riwayat milik user sendiri,
    // daftar approval, atau riwayat approval role). this._leaveCache diisi
    // oleh tiap fungsi render kartu cuti (lihat komentar "cache utk modal
    // progress" di tiap render*()).
    showApprovalProgress(id) {
        const item = (this._leaveCache && this._leaveCache[id]) || (this.leaveData || []).find(i => String(i.id) === String(id));
        if (!item) { toast.error('Data tidak ditemukan'); return; }
        const emp = (this._employees && this._employees.length) ? this._findEmployee(item.userId) : (auth.getCurrentUser() || {});
        const modal = document.getElementById('modal-approval-progress');
        const content = document.getElementById('approval-progress-content');
        if (!modal || !content) return;
        const typeLabels = {
            annual: 'Cuti Tahunan', important: 'Cuti Penting', sick: 'Cuti Sakit',
            besar: 'Cuti Besar', maternity: 'Cuti Melahirkan', other: 'Cuti Lainnya'
        };
        content.innerHTML = `
            <h3 style="margin-bottom:1rem;">${item.typeLabel || typeLabels[item.type] || 'Cuti'}</h3>
            ${this._renderApprovalStepperHtml(item, emp)}
            ${this._renderLampiranCutiHtml(item)}
            <div style="margin-top:1.25rem;text-align:right;">
                <button class="btn-secondary" onclick="document.getElementById('modal-approval-progress').style.display='none'">Tutup</button>
            </div>
        `;
        modal.style.display = 'flex';
    },

    // Admin / Manager functions
    async approveLeave(id) {
        if (!auth.isApprover()) {
            toast.error('Anda tidak memiliki akses!');
            return;
        }

        const user = auth.getCurrentUser();
        const approver = {
            id: user?.id,
            name: user?.name || '',
            nik: user?.nik || '',
            role: auth.isManager() ? 'manager' : 'admin'
        };

        try {
            const result = await api.approveLeave(id, approver);
            const leave = this.leaves.find(l => l.id === id);
            if (leave && result?.data) {
                Object.assign(leave, result.data);
            }
            this.renderLeaveList();
            this.updateStats();
            toast.success(approver.role === 'manager'
                ? 'Disetujui sebagai Manager! Menunggu persetujuan Direktur.'
                : 'Pengajuan cuti disetujui final!');
        } catch (error) {
            console.error('Error approving leave:', error);
        }
    },

    async rejectLeave(id) {
        if (!auth.isApprover()) {
            toast.error('Anda tidak memiliki akses!');
            return;
        }

        const user = auth.getCurrentUser();
        const approver = {
            id: user?.id,
            name: user?.name || '',
            nik: user?.nik || '',
            role: auth.isManager() ? 'manager' : 'admin'
        };

        try {
            await api.rejectLeave(id, approver);
            const leave = this.leaves.find(l => l.id === id);
            if (leave) {
                leave.status = 'rejected';
            }
            this.renderLeaveList();
            this.updateStats();
            toast.info('Pengajuan cuti ditolak!');
        } catch (error) {
            console.error('Error rejecting leave:', error);
        }
    },

    // =========================================================
    // APPROVAL BERTINGKAT: Asmen -> Manajer (bidang + HR) -> Direktur
    // Dipanggil dari router saat halaman approval-asmen/manajer/direktur dibuka
    // (bersamaan dengan izin.initApprovalPage(role) - lihat router.js).
    // Sengaja pakai list & modal TERPISAH dari izin.js ('approval-{role}-list-cuti',
    // 'modal-approval-cuti') supaya tidak mengganggu logika Izin yang sudah ada.
    // =========================================================
    async initApprovalPage(role) {
        await this.loadAllLeavesData();
        await this._ensureEmployeesLoaded();
        this.renderApprovalList(role);
        this._populateApprovalHistoryMonthFilter(role);
        this.renderApprovalHistory(role);
    },

    async loadAllLeavesData() {
        try {
            const result = await api.getAllLeaves();
            this.allLeavesData = result.data || [];
        } catch (error) {
            console.error('Gagal memuat semua data cuti:', error);
            this.allLeavesData = [];
        }
    },

    async _ensureEmployeesLoaded() {
        if (this._employees) return;
        try {
            const result = await api.getKaryawanList();
            this._employees = result.data || [];
        } catch (error) {
            console.error('Gagal memuat data karyawan:', error);
            this._employees = [];
        }
    },

    _findEmployee(userId) {
        return (this._employees || []).find(e => String(e.id) === String(userId)) || {};
    },

    // Sama seperti kriteria di renderApprovalList, tapi TANPA gate status -
    // dipakai khusus untuk kartu "Riwayat" (semua pengajuan cuti yang pernah
    // lewat tahap approval role ini, apapun status akhirnya sekarang:
    // pending, disetujui, atau ditolak).
    _leaveInScopeForRole(role) {
        const user = auth.getCurrentUser();
        const myEmployeeId = user?.employeeId || user?.id;
        const myBagian = String(user?.bagian || '').toUpperCase().trim();
        const isHrManajer = myBagian === 'UMUM DAN KEPEGAWAIAN';
        const data = this.allLeavesData || [];

        if (role === 'asmen') {
            return data.filter(l => String(l.asmenId) === String(myEmployeeId));
        }
        if (role === 'manajer') {
            return data.filter(l => {
                const pemohon = this._findEmployee(l.userId);
                const pemohonRole = pemohon.role || 'staff';
                const pemohonBagian = String(pemohon.bagian || '').toUpperCase().trim();

                if (pemohonRole === 'staff') return pemohonBagian === myBagian;
                if (pemohonRole === 'asmen') {
                    const isPemohonHr = pemohonBagian === 'UMUM DAN KEPEGAWAIAN';
                    if (isPemohonHr) return isHrManajer;
                    return pemohonBagian === myBagian || isHrManajer;
                }
                return false; // Pemohon Manajer: tahap ini dilewati sama sekali
            });
        }
        if (role === 'direktur') {
            return data; // Direktur adalah approver tertinggi untuk semua pengajuan cuti
        }
        return [];
    },

    /**
     * Isi dropdown filter bulan kartu "Riwayat Cuti" dari bulan-bulan yang
     * BENAR-BENAR ada di pengajuan cuti yang relevan buat role ini - sama
     * pola/perilakunya seperti izin.js: _populateApprovalHistoryMonthFilter.
     */
    _populateApprovalHistoryMonthFilter(role) {
        const select = document.getElementById(`approval-${role}-history-month-cuti`);
        if (!select) return;

        const monthNames = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        const scoped = this._leaveInScopeForRole(role);
        const months = [...new Set(scoped.map(l => (l.startDate || '').substring(0, 7)).filter(Boolean))];
        months.sort().reverse();

        const todayYM = (typeof dateTime !== 'undefined' && dateTime.getLocalDate) ? dateTime.getLocalDate().substring(0, 7) : '';
        if (todayYM && !months.includes(todayYM)) months.unshift(todayYM);

        const previouslySelected = select.value;
        select.innerHTML = months.map(ym => {
            const [y, m] = ym.split('-');
            return `<option value="${ym}">${monthNames[parseInt(m) - 1]} ${y}</option>`;
        }).join('');
        select.value = months.includes(previouslySelected) ? previouslySelected : (todayYM || months[0] || '');

        if (!select._historyFilterBound) {
            select.addEventListener('change', () => this.renderApprovalHistory(role));
            select._historyFilterBound = true;
        }
    },

    // Kartu "Riwayat Pengajuan Cuti" - beda dari renderApprovalList di atas
    // (yang cuma nampilin yang MASIH menunggu keputusan role ini), kartu ini
    // nampilin SEMUA pengajuan cuti yang relevan buat role ini di bulan yang
    // dipilih, apapun statusnya sekarang (menunggu/disetujui/ditolak) -
    // supaya bisa lihat riwayat lama, bukan cuma yang aktif hari ini.
    renderApprovalHistory(role) {
        const list = document.getElementById(`approval-${role}-history-list-cuti`);
        if (!list) return;

        const select = document.getElementById(`approval-${role}-history-month-cuti`);
        const selectedMonth = select ? select.value : '';
        let scoped = this._leaveInScopeForRole(role);
        if (selectedMonth) scoped = scoped.filter(l => (l.startDate || '').startsWith(selectedMonth));
        scoped = scoped.slice().sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));

        list.classList.add('ap-list');

        if (scoped.length === 0) {
            list.innerHTML = approvalUI.empty('fa-clock-rotate-left', 'Tidak ada riwayat pengajuan cuti di bulan ini');
            return;
        }

        list.innerHTML = approvalUI.board(
            ['Pemohon', 'Jenis Cuti', 'Tanggal', 'Keterangan', 'Status Persetujuan', 'Aksi'],
            scoped.map(item => this._apCutiRow(item, role, false)).join('')
        );
    },

    renderApprovalList(role) {
        const list = document.getElementById(`approval-${role}-list-cuti`);
        if (!list) return;

        const user = auth.getCurrentUser();
        const myEmployeeId = user?.employeeId || user?.id;
        const myBagian = String(user?.bagian || '').toUpperCase().trim();
        const isHrManajer = myBagian === 'UMUM DAN KEPEGAWAIAN';
        const data = this.allLeavesData || [];
        let filtered = [];

        if (role === 'asmen') {
            filtered = data.filter(l =>
                l.status === 'pending' && String(l.asmenId) === String(myEmployeeId)
            );
        } else if (role === 'manajer') {
            filtered = data.filter(l => {
                const pemohon = this._findEmployee(l.userId);
                const pemohonRole = pemohon.role || 'staff';
                const pemohonBagian = String(pemohon.bagian || '').toUpperCase().trim();
                const isPemohonHr = pemohonBagian === 'UMUM DAN KEPEGAWAIAN';
                // Gerbang awal: staff harus sudah asmen_approved, asmen (tahap
                // asmen dilewati) langsung dari status pending.
                const gateStatus = pemohonRole === 'staff' ? 'asmen_approved' : 'pending';

                if (pemohonRole === 'manajer') return false; // tahap ini dilewati sama sekali

                if (isPemohonHr) {
                    // Manajer bidang == Manajer HR (orang sama) -> 1x approval representasi
                    return isHrManajer && l.status === gateStatus;
                }

                // 2 tahap berurutan: (1) manajer bidang pemohon, (2) Manajer Umum & Kepegawaian
                if (l.status === gateStatus && pemohonBagian === myBagian) return true;
                if (l.status === 'manajer_bidang_approved' && isHrManajer) return true;
                return false;
            });
        } else if (role === 'direktur') {
            filtered = data.filter(l => {
                const pemohon = this._findEmployee(l.userId);
                const pemohonRole = pemohon.role || 'staff';
                if (pemohonRole === 'manajer') {
                    // Pemohon Manajer: Direktur SATU-SATUNYA approver
                    // representatif (tahap Manajer dilewati sama sekali) -
                    // approve-nya di sini TETAP final seperti biasa.
                    return l.status === 'pending';
                }
                // Staff & Asmen (bagian manapun, termasuk Asmen HR sendiri):
                // keputusan FINAL sudah di tahap Manajer (Manajer sekarang
                // mewakili Direktur, perubahan 2026-09-02 - lihat
                // approveLeaveData di Leave.gs). Direktur di sini CUMA
                // opsional meninjau (reviewedOnly=true, status TIDAK
                // berubah) - begitu sudah pernah ditinjau
                // (directorReviewedAt terisi), hilang dari daftar supaya
                // tidak menumpuk terus di antrean.
                return l.status === 'approved' && !l.directorReviewedAt;
            });
        }

        list.classList.add('ap-list');
        if (window.approvalUI) approvalUI.setCount(role, 'cuti', filtered.length);

        if (filtered.length === 0) {
            list.innerHTML = approvalUI.empty('fa-inbox', 'Tidak ada pengajuan cuti yang menunggu persetujuan Anda saat ini');
            return;
        }

        const sorted = filtered.sort((a, b) => new Date(b.appliedAt) - new Date(a.appliedAt));

        list.innerHTML = approvalUI.board(
            ['Pemohon', 'Jenis Cuti', 'Tanggal', 'Keterangan', 'Status Persetujuan', 'Aksi'],
            sorted.map(item => this._apCutiRow(item, role, true)).join('')
        );
    },

    // [TAMBAHAN 2026-10-06] Satu baris tabel approval cuti (dipakai kartu
    // "Menunggu Persetujuan" dan kartu "Riwayat"). Helper tampilannya ada di
    // window.approvalUI (akhir izin.js), style di css/izin.css.
    _apCutiMeta(type) {
        const meta = {
            annual:    ['#10B981', 'fa-umbrella-beach'],
            important: ['#3B82F6', 'fa-file-signature'],
            sick:      ['#EF4444', 'fa-briefcase-medical'],
            besar:     ['#8B5CF6', 'fa-plane-departure'],
            maternity: ['#EC4899', 'fa-baby'],
            other:     ['#6B7280', 'fa-ellipsis']
        };
        return meta[type] || ['#10B981', 'fa-umbrella-beach'];
    },

    _apCutiRow(item, role, withAction) {
        const ui = approvalUI;
        const emp = this._findEmployee(item.userId);
        this._leaveCache = this._leaveCache || {};
        this._leaveCache[item.id] = item; // cache utk modal progress (showApprovalProgress)

        const typeLabels = {
            annual: 'Cuti Tahunan',
            important: 'Cuti Alasan Penting',
            sick: 'Cuti Sakit',
            besar: 'Cuti Besar',
            maternity: 'Cuti Bersalin',
            other: 'Keterangan Lain-lain'
        };
        const typeLabel = item.typeLabel || typeLabels[item.type] || 'Cuti';
        const [accent, icon] = this._apCutiMeta(item.type);

        const startFmt = dateTime.formatDate(new Date(item.startDate), 'short');
        const endFmt = dateTime.formatDate(new Date(item.endDate), 'short');
        const dateMain = item.startDate !== item.endDate ? `${startFmt} - ${endFmt}` : startFmt;

        let dateSub = `<span class="ap-pill">${ui.esc(item.duration)} hari</span>`;
        const applied = item.appliedAt ? new Date(item.appliedAt) : null;
        if (applied && !isNaN(applied.getTime())) {
            dateSub += `<span>Diajukan ${ui.esc(dateTime.formatDate(applied, 'short'))}</span>`;
        }

        let stages = [];
        try { stages = this._buildApprovalStages(item, emp); } catch (e) { stages = []; }
        const statusLabel = this._getDetailedStatusLabel(item, emp);

        const actionHtml = withAction
            ? `<button type="button" class="ap-btn ap-btn-primary" onclick="cuti.openApprovalModal(${item.id}, '${role}')"><i class="fas fa-eye"></i> Lihat &amp; Proses</button>`
            : `<button type="button" class="ap-btn ap-btn-ghost" onclick="cuti.showApprovalProgress(${item.id})"><i class="fas fa-list-check"></i> Detail</button>`;

        return ui.row(accent, [
            { cls: 'ap-c-who', html: ui.who(emp.nama || 'Tidak diketahui', [emp.jabatan, emp.bagian]) },
            { label: 'Jenis Cuti', html: ui.chip(typeLabel, icon) },
            { label: 'Tanggal', html: `<div class="ap-date-main">${ui.esc(dateMain)}</div><div class="ap-date-sub">${dateSub}</div>` },
            { cls: 'ap-c-note', label: 'Keterangan', html: `<div class="ap-note" title="${ui.esc(item.reason || '')}">${item.reason ? ui.esc(item.reason) : '<span class="ap-muted">-</span>'}</div>` },
            { cls: 'ap-c-prog', label: 'Status Persetujuan', html: ui.progress(stages, item.status, statusLabel, `cuti.showApprovalProgress(${item.id})`) },
            { cls: 'ap-c-act', html: actionHtml }
        ], 'cuti');
    },

    openApprovalModal(id, role) {
        this._openModalId = id;
        const item = this.allLeavesData.find(l => String(l.id) === String(id));
        const modal = document.getElementById('modal-approval-cuti');
        const content = document.getElementById('approval-cuti-content');
        if (!item || !modal || !content) return;

        const emp = this._findEmployee(item.userId);
        const typeLabels = {
            annual: 'Cuti Tahunan',
            important: 'Cuti Alasan Penting',
            sick: 'Cuti Sakit',
            besar: 'Cuti Besar',
            maternity: 'Cuti Bersalin',
            other: 'Keterangan Lain-lain'
        };
        const typeLabel = item.typeLabel || typeLabels[item.type] || 'Cuti';
        const startFormatted = dateTime.formatDate(new Date(item.startDate), 'short');
        const endFormatted = dateTime.formatDate(new Date(item.endDate), 'short');
        const dateDisplay = item.startDate !== item.endDate
            ? `${startFormatted} - ${endFormatted}` : startFormatted;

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

        // Direktur punya 2 pilihan keputusan: Setuju, atau Tunda (dengan
        // tanggal "Sampai dengan Tanggal ..."). Asmen/Manajer cuma Setuju/Tolak.
        // KHUSUS Direktur DAN pengajuan yang statusnya SUDAH 'approved'
        // (final di tahap Manajer, perubahan 2026-09-02): Direktur di sini
        // CUMA meninjau (reviewedOnly), jadi Tolak/Tunda SENGAJA
        // disembunyikan - menolak/menunda cuti yang kuotanya sudah terpotong
        // & Riwayat Absensinya sudah ditandai izin bisa bikin data
        // tidak konsisten. Cukup 1 tombol "Tandai Sudah Ditinjau".
        const isDirektur = role === 'direktur';
        const isReviewOnly = isDirektur && item.status === 'approved';
        const actionButtons = isReviewOnly ? `
            <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;">
                <button class="btn-primary" onclick="cuti.submitApproval(${item.id}, '${role}', 'approve')">
                    <i class="fas fa-check"></i> Tandai Sudah Ditinjau
                </button>
            </div>
        ` : isDirektur ? `
            <div class="form-group" id="cuti-tunda-date-group" style="display:none;margin-top:10px;">
                <label for="cuti-tunda-sampai">Sampai dengan Tanggal</label>
                <input type="date" id="cuti-tunda-sampai">
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap;">
                <button class="btn-secondary" onclick="cuti.submitApproval(${item.id}, '${role}', 'reject')">
                    <i class="fas fa-times"></i> Tolak
                </button>
                <button class="btn-secondary" onclick="cuti.toggleTundaDate(true)" id="btn-cuti-tunda">
                    <i class="fas fa-clock"></i> Tunda
                </button>
                <button class="btn-primary" onclick="cuti.submitApproval(${item.id}, '${role}', 'approve')">
                    <i class="fas fa-check"></i> Setuju
                </button>
            </div>
        ` : `
            <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px;">
                <button class="btn-secondary" onclick="cuti.submitApproval(${item.id}, '${role}', 'reject')">
                    <i class="fas fa-times"></i> Tolak
                </button>
                <button class="btn-primary" onclick="cuti.submitApproval(${item.id}, '${role}', 'approve')">
                    <i class="fas fa-check"></i> Setuju
                </button>
            </div>
        `;

        content.innerHTML = `
            <div style="text-align:center;margin-bottom:1.25rem;">
                <div style="width:56px;height:56px;border-radius:50%;background:rgba(245,158,11,0.12);color:var(--color-primary);display:flex;align-items:center;justify-content:center;font-size:1.4rem;margin:0 auto 10px;">
                    <i class="fas fa-umbrella-beach"></i>
                </div>
                <h3 style="font-size:1.05rem;margin-bottom:4px;">${typeLabel}</h3>
                <span class="izin-status ${item.status}">${this._getDetailedStatusLabel(item, emp)}</span>
            </div>

            ${infoRow('fa-user', 'Nama Karyawan', emp.nama || '-')}
            ${infoRow('fa-briefcase', 'Jabatan', emp.jabatan || '-')}
            ${infoRow('fa-calendar-day', 'Tanggal Cuti', `${dateDisplay} (${item.duration} hari)`)}

            <div style="margin-top:14px;">
                <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.02em;margin-bottom:8px;">Progress Persetujuan</div>
                ${this._renderApprovalStepperHtml(item, emp)}
            </div>

            <div style="margin-top:14px;">
                <div style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.02em;margin-bottom:6px;">Untuk Keperluan</div>
                <div style="background:var(--color-gray-50);border-radius:10px;padding:12px 14px;font-size:0.88rem;color:var(--text-primary);line-height:1.5;">${item.reason || '-'}</div>
            </div>

            ${this._renderLampiranCutiHtml(item)}

            ${(role === 'direktur' && auth.isAdmin()) ? `
            <div style="margin-top:14px;padding:10px 14px;border-radius:10px;background:rgba(245,158,11,0.10);border-left:3px solid var(--color-primary);font-size:0.82rem;color:var(--text-primary);line-height:1.5;">
                <i class="fas fa-user-shield" style="margin-right:6px;color:var(--color-primary);"></i>
                Anda memproses ini <strong>mewakili Direktur</strong>. Di riwayat, keputusan akan tercatat sebagai <strong>diwakilkan oleh Admin</strong>.
            </div>` : ''}

            <div class="form-group" style="margin-top:14px;">
                <label for="approval-catatan-cuti" onclick="document.getElementById('approval-catatan-cuti')?.focus()">Catatan${role === 'asmen' ? ' (opsional)' : ''}</label>
                ${richNote.editorHtml('approval-catatan-cuti')}
            </div>

            ${window.paraf ? paraf.editorHtml('approval-paraf-cuti') : ''}

            ${actionButtons}
        `;

        modal.style.display = 'flex';
        // [TAMBAHAN] Aktifkan kanvas paraf (opsional) di modal approval.
        if (window.paraf) paraf.init('approval-paraf-cuti');
    },

    // Toggle tampilan input tanggal "Sampai dengan Tanggal ..." saat Direktur
    // klik tombol Tunda. Klik lagi tombol Setuju/Tolak akan tetap submit biasa;
    // untuk konfirmasi Tunda, klik tombol "Tunda" sekali lagi setelah tanggal diisi.
    toggleTundaDate(show) {
        const group = document.getElementById('cuti-tunda-date-group');
        const btn = document.getElementById('btn-cuti-tunda');
        if (!group) return;

        if (show && group.style.display === 'none') {
            group.style.display = 'block';
            if (btn) {
                btn.innerHTML = '<i class="fas fa-check"></i> Konfirmasi Tunda';
                btn.setAttribute('onclick', `cuti.submitApproval(${this._currentModalId()}, 'direktur', 'postpone')`);
            }
        }
    },

    // Helper kecil untuk ambil id item yang sedang dibuka di modal, dipakai
    // toggleTundaDate() karena tombol Tunda butuh tahu id-nya juga.
    _currentModalId() {
        return this._openModalId;
    },

    closeApprovalModal() {
        const modal = document.getElementById('modal-approval-cuti');
        if (modal) modal.style.display = 'none';
    },

    async submitApproval(id, role, decision) {
        this._openModalId = id;
        const catatan = richNote.getValue('approval-catatan-cuti');
        // [TAMBAHAN] Paraf + tanggal paraf (OPSIONAL) - hanya saat menyetujui.
        const parafData = (decision === 'approve' && window.paraf) ? paraf.getValue('approval-paraf-cuti') : null;
        const tundaSampai = document.getElementById('cuti-tunda-sampai')?.value || '';

        if (decision === 'postpone' && !tundaSampai) {
            toast.error('Silakan isi tanggal "Sampai dengan Tanggal" terlebih dahulu!');
            return;
        }

        // [TAMBAHAN] Loading state di tombol yang diklik, supaya user tahu
        // prosesnya masih berjalan (bukan diam/macet) selagi menunggu respons
        // server - pola SAMA PERSIS dengan adminApprovalModal.confirm()
        // (admin-approval-modal.js) yang sudah ada. Tombol LAIN di modal yang
        // sama (mis. "Tolak" saat "Setuju" sedang diproses) ikut dinonaktifkan
        // sementara, supaya tidak ada 2 keputusan terkirim bersamaan.
        // window.event dipakai (BUKAN mengubah atribut onclick di render()) -
        // ini tombolnya sendiri dibuat lewat onclick="cuti.submitApproval(...)"
        // inline, jadi window.event masih menunjuk ke event klik yang memicu
        // pemanggilan fungsi ini (valid karena diambil SEBELUM await pertama).
        const clickedBtn = window.event?.target?.closest('button') || null;
        const modalButtons = document.getElementById('approval-cuti-content')?.querySelectorAll('button') || [];
        const originalBtnHtml = clickedBtn ? clickedBtn.innerHTML : null;
        modalButtons.forEach(b => { b.disabled = true; });
        if (clickedBtn) {
            clickedBtn.style.opacity = '0.7';
            clickedBtn.style.cursor = 'not-allowed';
            clickedBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Memproses...';
        }
        const restoreApprovalButtons = () => {
            modalButtons.forEach(b => { b.disabled = false; });
            if (clickedBtn) {
                clickedBtn.style.opacity = '';
                clickedBtn.style.cursor = 'pointer';
                clickedBtn.innerHTML = originalBtnHtml;
            }
        };

        const user = auth.getCurrentUser();

        // [TAMBAHAN] Sama seperti submitApproval() di izin.js - lihat catatan
        // lengkap di sana. Tahap Direktur yang di-approve Admin (mewakili)
        // namanya diganti literal "Admin", bukan nama pribadi admin yang login.
        const isAdminActingForDirektur = role === 'direktur' && auth.isAdmin();

        const approver = {
            id: user?.employeeId || user?.id,
            name: isAdminActingForDirektur ? 'Admin' : user?.name,
            nik: user?.nik,
            role: role,
            bagian: user?.bagian
        };

        try {
            let result;
            if (decision === 'approve') {
                result = await api.approveLeave(id, approver, catatan, parafData);
            } else if (decision === 'postpone') {
                result = await api.postponeLeave(id, approver, catatan, tundaSampai);
            } else {
                result = await api.rejectLeave(id, approver, catatan);
            }

            if (!result.success) {
                toast.error(result.error || 'Gagal memproses pengajuan');
                restoreApprovalButtons();
                return;
            }

            const idx = this.allLeavesData.findIndex(l => String(l.id) === String(id));
            if (idx > -1) this.allLeavesData[idx] = { ...this.allLeavesData[idx], ...result.data };

            this.closeApprovalModal();
            this.renderApprovalList(role);
            this._populateApprovalHistoryMonthFilter(role);
            this.renderApprovalHistory(role);

            const messages = { approve: 'Pengajuan cuti disetujui', reject: 'Pengajuan cuti ditolak', postpone: 'Pengajuan cuti ditunda' };
            if (decision === 'approve' && result.reviewedOnly) {
                // Direktur "approve" Cuti yang pemohonnya BUKAN Manajer - ini
                // CUMA catatan peninjauan beliau, keputusan final SUDAH
                // tuntas di tahap Manajer bagian terkait sebelumnya (email &
                // efek samping/potong kuota sudah terjadi saat itu, TIDAK
                // diulang lagi di sini) - perubahan 2026-09-02, Manajer jadi
                // approver final untuk pemohon staff/asmen (lihat
                // approveLeaveData di Leave.gs).
                toast.success('Peninjauan Anda tercatat. Pengajuan ini sudah final disetujui oleh Manajer terkait.');
            } else {
                toast.success(messages[decision] || 'Berhasil diproses');
            }

            // Sama seperti di izin.js: kalau ini approval TAHAP TERAKHIR
            // (status jadi 'approved' sepenuhnya), otomatis generate PDF
            // (persis tampilan "Cetak Surat") dan kirim ke email pemohon.
            // SENGAJA DILEWATI kalau reviewedOnly (Direktur cuma meninjau
            // pengajuan yang statusnya SUDAH 'approved' sejak tahap Manajer
            // sebelumnya) - supaya email TIDAK terkirim DUA KALI.
            if (decision === 'approve' && !result.reviewedOnly && result.data && result.data.status === 'approved' && window.printLetters) {
                printLetters.sendSuratEmailIfApproved('cuti', result.data);
            }
        } catch (error) {
            console.error('Error submitApproval (cuti):', error);
            toast.error('Terjadi kesalahan, silakan coba lagi.');
            restoreApprovalButtons();
        }
    }
};

// Global init function
window.initCuti = () => {
    cuti.init();
};

// Expose cuti object
window.cuti = cuti;

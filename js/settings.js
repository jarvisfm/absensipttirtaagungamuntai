/**
 * Portal Karyawan - Settings
 * Admin settings functionality
 */

const settings = {
    officeLocations: [],

    async init() {
        // Check if admin
        if (!auth.isAdmin()) {
            toast.error('Anda tidak memiliki akses ke halaman ini!');
            router.navigate('dashboard');
            return;
        }

        await this.loadSettings();
        this.initForms();
        try { this._injectLiburCard(); this.loadLibur(); } catch (e) { console.error('Kartu Hari Libur Nasional gagal dibuat:', e); }
    },

    // ===== Hari Libur Nasional (diinput Admin; langsung tersimpan, tidak lewat tombol Simpan Pengaturan) =====
    liburYear: new Date().getFullYear(),
    liburData: null, // { admin: [...], semua: { 'yyyy-MM-dd': nama } }

    _hlEsc(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },

    _injectLiburCard() {
        if (document.getElementById('st-libur-card')) return;
        const grid = document.querySelector('#page-settings .settings-grid');
        if (!grid) return;
        const sec = document.createElement('section');
        sec.className = 'settings-card st-card';
        sec.id = 'st-libur-card';
        const now = new Date().getFullYear();
        const yearOpts = [now - 1, now, now + 1, now + 2].map(y => `<option value="${y}"${y === this.liburYear ? ' selected' : ''}>${y}</option>`).join('');
        sec.innerHTML = `
            <div class="st-card-head"><span class="st-ic st-ic-red"><i class="fas fa-flag"></i></span>
                <div><h3>Hari Libur Nasional</h3><p>Tanggal merah yang ditentukan Admin</p></div></div>
            <div class="system-settings">
                <div class="setting-item" style="flex-direction:column;align-items:stretch;gap:10px;">
                    <div class="setting-info"><span class="setting-name">Tambah Hari Libur</span>
                        <span class="setting-desc">Berlaku otomatis di absensi, izin, cuti, jadwal jaga operator, dan Excel Konsolidasi. <b>Tersimpan langsung</b> (tidak perlu tombol Simpan Pengaturan). Tanggal yang sudah ada akan diperbarui namanya.</span></div>
                    <div class="st-hl-form">
                        <input type="date" id="st-hl-tgl" aria-label="Tanggal">
                        <input type="text" id="st-hl-nama" maxlength="100" placeholder="mis. Hari Kemerdekaan RI" aria-label="Nama hari libur">
                        <button type="button" class="st-add-btn" id="st-hl-add" onclick="settings.addLibur()"><i class="fas fa-plus"></i> Tambah</button>
                    </div>
                </div>
                <div class="setting-item" style="flex-direction:column;align-items:stretch;gap:10px;">
                    <div class="st-hl-head"><span class="setting-name">Daftar Tanggal Merah</span>
                        <select id="st-hl-year" onchange="settings.ubahTahunLibur(this.value)" aria-label="Tahun">${yearOpts}</select></div>
                    <div id="st-hl-list" class="st-hl-list"><div class="st-hl-empty"><i class="fas fa-spinner fa-spin"></i> Memuat...</div></div>
                </div>
            </div>`;
        grid.appendChild(sec);
    },

    async ubahTahunLibur(y) {
        this.liburYear = parseInt(y, 10) || new Date().getFullYear();
        await this.loadLibur();
    },

    async loadLibur() {
        const list = document.getElementById('st-hl-list');
        if (!list) return;
        const tahun = this.liburYear;
        try {
            const res = await api.getHariLiburAdmin(tahun);
            if (tahun !== this.liburYear) return; // ganti tahun selagi memuat
            if (!res || !res.success) {
                list.innerHTML = `<div class="st-hl-empty">${this._hlEsc((res && res.error) || 'Gagal memuat daftar hari libur')}</div>`;
                return;
            }
            this.liburData = res.data || { admin: [], semua: {} };
        } catch (e) {
            console.error('Gagal memuat hari libur:', e);
            list.innerHTML = '<div class="st-hl-empty">Gagal memuat daftar hari libur</div>';
            return;
        }
        this.renderLibur();
    },

    _hlTanggalLabel(tgl) {
        const m = String(tgl).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return this._hlEsc(tgl);
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        try { return d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
        catch (e) { return `${m[3]}/${m[2]}/${m[1]}`; }
    },

    renderLibur() {
        const list = document.getElementById('st-hl-list');
        if (!list || !this.liburData) return;
        const adminByDate = {};
        (this.liburData.admin || []).forEach(r => { adminByDate[r.tanggal] = r; });
        const semua = this.liburData.semua || {};
        const tanggal = Object.keys(semua).sort();
        if (!tanggal.length) { list.innerHTML = '<div class="st-hl-empty">Belum ada tanggal merah untuk tahun ini.</div>'; return; }
        list.innerHTML = tanggal.map(t => {
            const adm = adminByDate[t];
            const aksi = adm
                ? `<span class="st-hl-badge adm">Admin</span><button type="button" class="st-hl-del" title="Hapus" onclick="settings.deleteLibur('${this._hlEsc(adm.id)}')"><i class="fas fa-trash"></i></button>`
                : `<span class="st-hl-badge">Bawaan</span><button type="button" class="st-hl-del" title="Hapus" onclick="settings.deleteLiburBawaan('${this._hlEsc(t)}')"><i class="fas fa-trash"></i></button>`;
            return `<div class="st-hl-row">
                <div class="st-hl-info"><b>${this._hlEsc(semua[t])}</b><small>${this._hlEsc(this._hlTanggalLabel(t))}</small></div>
                <div class="st-hl-act">${aksi}</div>
            </div>`;
        }).join('');
    },

    async addLibur() {
        if (this._hlSaving) return;
        const tgl = ((document.getElementById('st-hl-tgl') || {}).value || '').trim();
        const nama = ((document.getElementById('st-hl-nama') || {}).value || '').trim();
        if (!tgl) { toast.error('Pilih tanggal hari libur'); return; }
        if (!nama) { toast.error('Nama hari libur wajib diisi'); return; }
        const btn = document.getElementById('st-hl-add');
        this._hlSaving = true;
        if (btn) btn.disabled = true;
        try {
            const res = await api.saveHariLibur({ tanggal: tgl, nama });
            if (!res || !res.success) { toast.error((res && res.error) || 'Gagal menyimpan hari libur'); return; }
            toast.success(res.data && res.data.diperbarui ? 'Nama hari libur diperbarui' : 'Hari libur ditambahkan');
            const nm = document.getElementById('st-hl-nama'); if (nm) nm.value = '';
            const yr = parseInt(tgl.substring(0, 4), 10);
            if (yr && yr !== this.liburYear) {
                this.liburYear = yr;
                const sel = document.getElementById('st-hl-year');
                if (sel) {
                    if (!Array.from(sel.options).some(o => o.value === String(yr))) sel.insertAdjacentHTML('beforeend', `<option value="${yr}">${yr}</option>`);
                    sel.value = String(yr);
                }
            }
            await this.loadLibur();
        } catch (e) {
            console.error('Gagal menyimpan hari libur:', e);
            toast.error('Terjadi kesalahan saat menyimpan hari libur');
        } finally {
            this._hlSaving = false;
            if (btn) btn.disabled = false;
        }
    },

    // [TAMBAHAN 21 Des 2026] Modal konfirmasi hapus hari libur (pengganti confirm() bawaan browser).
    // Mengembalikan Promise<boolean>: true = Hapus, false = Batal / klik di luar / tombol Esc.
    _konfirmasiHapusLibur({ nama, tanggal, bawaan }) {
        return new Promise(resolve => {
            const old = document.getElementById('hl-confirm-modal');
            if (old) old.remove();
            if (!document.getElementById('hl-confirm-style')) {
                const st = document.createElement('style');
                st.id = 'hl-confirm-style';
                st.textContent = `
                    @keyframes hlPop { from { opacity: 0; transform: translateY(10px) scale(.97); } to { opacity: 1; transform: none; } }
                    #hl-confirm-modal .hl-box { animation: hlPop .18s ease-out; }
                    #hl-confirm-modal .hl-btn { flex: 1; padding: 11px 12px; border-radius: 10px; font: inherit; font-weight: 600; font-size: .9rem; cursor: pointer; transition: background .15s, transform .05s; }
                    #hl-confirm-modal .hl-btn:active { transform: scale(.98); }
                    #hl-confirm-modal .hl-cancel { background: #fff; border: 1px solid #cbd5e1; color: #475569; }
                    #hl-confirm-modal .hl-cancel:hover { background: #f1f5f9; }
                    #hl-confirm-modal .hl-ok { background: #dc2626; border: 1px solid #dc2626; color: #fff; }
                    #hl-confirm-modal .hl-ok:hover { background: #b91c1c; }
                    #hl-confirm-modal .hl-ok:disabled { opacity: .7; cursor: default; }`;
                document.head.appendChild(st);
            }
            let tglPanjang = tanggal || '';
            try {
                if (/^\d{4}-\d{2}-\d{2}$/.test(tglPanjang)) {
                    const [y, m, d] = tglPanjang.split('-').map(Number);
                    tglPanjang = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
                }
            } catch (e) { /* pakai teks apa adanya */ }
            const overlay = document.createElement('div');
            overlay.id = 'hl-confirm-modal';
            overlay.className = 'modal-overlay';
            overlay.style.cssText = 'display:flex;z-index:10000;';
            overlay.innerHTML = `
                <div class="modal-container hl-box" style="max-width:430px;width:92%;" role="dialog" aria-modal="true">
                    <div style="padding:1.75rem 1.5rem 1.4rem;">
                        <div style="text-align:center;">
                            <div style="width:58px;height:58px;border-radius:50%;background:#FEE2E2;color:#DC2626;display:flex;align-items:center;justify-content:center;margin:0 auto .9rem;font-size:1.45rem;">
                                <i class="fas fa-calendar-xmark"></i>
                            </div>
                            <h3 style="margin:0 0 .25rem;font-size:1.1rem;">Hapus Hari Libur?</h3>
                            <p style="margin:0 0 1rem;color:#64748b;font-size:.85rem;">Tindakan ini mengubah perhitungan absensi.</p>
                        </div>
                        <div style="display:flex;align-items:center;gap:12px;background:#FEF2F2;border:1px solid #FECACA;border-radius:12px;padding:12px 14px;margin-bottom:.9rem;">
                            <div style="width:38px;height:38px;border-radius:10px;background:#fff;color:#DC2626;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><i class="fas fa-flag"></i></div>
                            <div style="min-width:0;">
                                <div data-f="nama" style="font-weight:700;font-size:.92rem;color:#7f1d1d;word-break:break-word;"></div>
                                <div data-f="tgl" style="font-size:.8rem;color:#b91c1c;margin-top:2px;"></div>
                            </div>
                        </div>
                        <ul style="margin:0 0 1.1rem;padding:0;list-style:none;font-size:.82rem;color:#475569;line-height:1.5;display:flex;flex-direction:column;gap:6px;">
                            <li style="display:flex;gap:8px;"><i class="fas fa-circle-info" style="color:#f59e0b;margin-top:3px;"></i><span>Tanggal ini <b>tidak lagi dianggap tanggal merah</b> di absensi, izin, cuti, dan jadwal jaga.</span></li>
                            <li data-f="pulih" style="display:flex;gap:8px;"><i class="fas fa-rotate-left" style="color:#3b82f6;margin-top:3px;"></i><span></span></li>
                        </ul>
                        <div style="display:flex;gap:10px;">
                            <button type="button" class="hl-btn hl-cancel" data-act="cancel">Batal</button>
                            <button type="button" class="hl-btn hl-ok" data-act="ok"><i class="fas fa-trash-alt"></i> Ya, Hapus</button>
                        </div>
                    </div>
                </div>`;
            // Teks dinamis lewat textContent (aman dari karakter HTML).
            overlay.querySelector('[data-f="nama"]').textContent = nama || '(tanpa nama)';
            overlay.querySelector('[data-f="tgl"]').textContent = tglPanjang;
            overlay.querySelector('[data-f="pulih"] span').textContent = bawaan
                ? 'Untuk memulihkan, tambahkan lagi tanggal yang sama lewat form Tambah.'
                : 'Libur buatan Admin ini akan dihapus. Untuk memulihkan, tambahkan lagi lewat form Tambah.';
            document.body.appendChild(overlay);

            let selesai = false;
            const tutup = (hasil) => {
                if (selesai) return;
                selesai = true;
                document.removeEventListener('keydown', onKey);
                overlay.remove();
                resolve(hasil);
            };
            const onKey = (e) => { if (e.key === 'Escape') tutup(false); };
            document.addEventListener('keydown', onKey);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) tutup(false); });
            overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => tutup(false));
            const ok = overlay.querySelector('[data-act="ok"]');
            ok.addEventListener('click', () => tutup(true));
            setTimeout(() => { try { ok.focus(); } catch (e) { /* abaikan */ } }, 0);
        });
    },

    async deleteLibur(id) {
        const r = ((this.liburData && this.liburData.admin) || []).find(x => String(x.id) === String(id));
        if (!(await this._konfirmasiHapusLibur({ nama: r ? r.nama : '', tanggal: r ? r.tanggal : '', bawaan: false }))) return;
        try {
            const res = await api.deleteHariLibur(id);
            if (!res || !res.success) { toast.error((res && res.error) || 'Gagal menghapus hari libur'); return; }
            toast.success('Hari libur dihapus');
            await this.loadLibur();
        } catch (e) {
            console.error('Gagal menghapus hari libur:', e);
            toast.error('Terjadi kesalahan saat menghapus hari libur');
        }
    },

    // Hapus tanggal merah bawaan/kalender (yang bukan buatan Admin) - tanggalnya ditandai 'dihapus' di sheet HariLibur.
    async deleteLiburBawaan(tgl) {
        const nama = ((this.liburData && this.liburData.semua) || {})[tgl] || '';
        if (!(await this._konfirmasiHapusLibur({ nama, tanggal: tgl, bawaan: true }))) return;
        try {
            const res = await api.deleteHariLibur('', tgl, nama);
            if (!res || !res.success) { toast.error((res && res.error) || 'Gagal menghapus hari libur'); return; }
            toast.success('Hari libur dihapus');
            await this.loadLibur();
        } catch (e) {
            console.error('Gagal menghapus hari libur:', e);
            toast.error('Terjadi kesalahan saat menghapus hari libur');
        }
    },

    async loadSettings() {
        try {
            const settingsResult = await api.getSettings();

            const allSettings = settingsResult.data || {};

            // System settings
            // PENTING: Google Sheets otomatis mengubah teks "true"/"false"
            // yang disimpan jadi tipe boolean asli, dan dibaca balik sebagai
            // "TRUE"/"FALSE" (huruf besar semua) - bukan "true" huruf kecil
            // seperti saat pertama disimpan. Makanya dicek tanpa peduli
            // besar/kecil huruf, supaya checkbox-nya tidak salah tampil
            // "off" padahal sebenarnya aktif di database.
            if (allSettings.face_recognition !== undefined) {
                const el = document.getElementById('setting-face-recognition');
                if (el) el.checked = String(allSettings.face_recognition).toLowerCase() === 'true' || allSettings.face_recognition === true;
            }
            // Mode Face Recognition (cabang saat toggle ON): 'static' = cocokkan
            // foto profil tanpa liveness, 'video' = cocokkan + liveness kedip.
            // Belum pernah diatur = 'video' (perilaku lama saat toggle ON).
            {
                const modeStatic = document.getElementById('setting-face-mode-static');
                const modeVideo  = document.getElementById('setting-face-mode-video');
                const isStatic = String(allSettings.face_recognition_mode || '').toLowerCase() === 'static';
                if (modeStatic) modeStatic.checked = isStatic;
                if (modeVideo)  modeVideo.checked  = !isStatic;
                this._updateFaceModeVisibility();
            }
            if (allSettings.location_tracking !== undefined) {
                const el = document.getElementById('setting-location-tracking');
                if (el) el.checked = String(allSettings.location_tracking).toLowerCase() === 'true' || allSettings.location_tracking === true;
            }
            // Cuti Tahunan ON/OFF (global) - belum pernah diatur = ON.
            // Dicek tanpa peduli besar/kecil huruf (lihat catatan di atas).
            if (allSettings.cuti_tahunan_aktif !== undefined) {
                const el = document.getElementById('setting-cuti-tahunan');
                if (el) el.checked = String(allSettings.cuti_tahunan_aktif).toLowerCase() !== 'false';
            }
            // Kunci Jadwal Jaga Operator - belum pernah diatur = tidak dikunci (OFF).
            {
                const el = document.getElementById('setting-jjo-lock');
                if (el) el.checked = String(allSettings.jadwal_jaga_operator_lock).toLowerCase() === 'true';
                this._jjoLockPrev = !!(el && el.checked);
            }
            if (allSettings.location_radius !== undefined) {
                const el = document.getElementById('setting-location-radius');
                if (el) el.value = allSettings.location_radius;
            }
            // Koordinat Kantor - bisa lebih dari 1 lokasi (Kantor Pusat,
            // Unit SPAM, dsb), disimpan sebagai JSON array di key
            // "office_locations". Fallback ke field lama office_lat/
            // office_lng (1 lokasi) kalau belum pernah diisi versi baru ini.
            this.officeLocations = [];
            if (allSettings.office_locations) {
                try {
                    const parsed = JSON.parse(allSettings.office_locations);
                    if (Array.isArray(parsed)) this.officeLocations = parsed;
                } catch (e) { /* JSON rusak, biarkan kosong */ }
            }
            if (this.officeLocations.length === 0 && allSettings.office_lat && allSettings.office_lng) {
                this.officeLocations = [{ nama: 'Kantor', lat: allSettings.office_lat, lng: allSettings.office_lng }];
            }
            this.renderOfficeLocations();
        } catch (error) {
            console.error('Error loading settings:', error);
            // PENTING: sebelumnya kalau load gagal, form tetap menampilkan
            // nilai default HTML (radius 100, koordinat kosong) TANPA ada
            // tanda apa pun ke admin - kelihatan seperti data asli padahal
            // sebenarnya gagal dimuat dari database. Sekarang admin diberi
            // tahu supaya tidak salah kira nilai yang tampil = nilai
            // tersimpan, dan tahu harus refresh/coba lagi.
            toast.error('Gagal memuat pengaturan dari server. Nilai yang tampil BUKAN data tersimpan - refresh halaman lalu coba lagi.');
        }
    },

    initForms() {
        // Sub-opsi mode Face Recognition hanya tampil saat toggle ON
        const faceToggle = document.getElementById('setting-face-recognition');
        if (faceToggle) faceToggle.onchange = () => this._updateFaceModeVisibility();
        this._updateFaceModeVisibility();

        // Save system settings
        const saveSystemBtn = document.getElementById('btn-save-system');
        if (saveSystemBtn) {
            saveSystemBtn.addEventListener('click', () => this.saveSystemSettings());
        }
    },

    _updateFaceModeVisibility() {
        const toggle = document.getElementById('setting-face-recognition');
        const wrap = document.getElementById('face-recognition-mode-wrap');
        if (wrap) wrap.style.display = (toggle && toggle.checked) ? 'flex' : 'none';
    },

    // Layar loading saat menyimpan Pengaturan (menutup halaman + mencegah klik ganda).
    // Tombol "Simpan Pengaturan": state menyimpan (progress bar di dalam tombol) -> Tersimpan / Gagal -> kembali normal.
    _SAVE_IDLE: '<i class="fas fa-save"></i><span>Simpan Pengaturan</span>',

    _showSaveLoading() {
        const b = document.getElementById('btn-save-system');
        if (!b) return;
        clearInterval(this._saveProg);
        clearTimeout(this._saveBtnT);
        this._saveHasil = null;
        b.classList.remove('done', 'fail');
        b.classList.add('saving');
        b.disabled = true;
        b.setAttribute('aria-busy', 'true');
        b.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i><span>Menyimpan...</span><i class="st-save-bar"></i>';
        const bar = b.querySelector('.st-save-bar');
        let p = 8;
        bar.style.width = p + '%';
        // Bar bergerak melambat mendekati 92% selama menunggu server, lalu penuh saat selesai.
        this._saveProg = setInterval(() => { p += (92 - p) * 0.12; bar.style.width = p.toFixed(1) + '%'; }, 250);
    },

    _hideSaveLoading() {
        const b = document.getElementById('btn-save-system');
        const old = document.getElementById('settings-save-loading'); // overlay versi lama, jaga-jaga
        if (old) old.remove();
        if (!b) return;
        clearInterval(this._saveProg);
        const bar = b.querySelector('.st-save-bar');
        if (bar) bar.style.width = '100%';
        const ok = this._saveHasil !== 'fail';
        this._saveBtnT = setTimeout(() => {
            b.classList.remove('saving');
            b.classList.add(ok ? 'done' : 'fail');
            b.setAttribute('aria-busy', 'false');
            b.innerHTML = ok ? '<i class="fas fa-check"></i><span>Tersimpan</span>' : '<i class="fas fa-triangle-exclamation"></i><span>Gagal, coba lagi</span>';
            this._saveBtnT = setTimeout(() => {
                b.classList.remove('done', 'fail');
                b.disabled = false;
                b.innerHTML = this._SAVE_IDLE;
            }, ok ? 2200 : 2800);
        }, 350);
        if (!ok) b.disabled = false; // gagal: boleh langsung coba lagi
    },

    async saveSystemSettings() {
        if (this._savingSystem) return; // cegah klik ganda saat simpan masih berjalan
        const faceRecognition  = document.getElementById('setting-face-recognition');
        const locationTracking = document.getElementById('setting-location-tracking');
        const locationRadius   = document.getElementById('setting-location-radius');
        const cutiTahunan      = document.getElementById('setting-cuti-tahunan');
        const jjoLock          = document.getElementById('setting-jjo-lock');
        // Catat KAPAN kunci Jadwal Jaga Operator dinyalakan (supaya jatah "upload 1x saat
        // dikunci" user mulai dari awal tiap kunci baru dinyalakan).
        const jjoLockBaru = !!(jjoLock && jjoLock.checked && !this._jjoLockPrev);

        this._syncOfficeLocationsFromDOM();

        // Validasi tiap lokasi kantor yang diisi. Baris yang benar-benar
        // kosong total (belum diisi apa-apa) dilewati saja, bukan dianggap
        // error - supaya admin yang menambah baris kosong lalu berubah
        // pikiran tidak perlu mengisi/menghapusnya dulu sebelum simpan.
        const validLocations = [];
        for (const loc of this.officeLocations) {
            const namaKosong = !loc.nama || !String(loc.nama).trim();
            const latKosong = loc.lat === '' || loc.lat === undefined || loc.lat === null;
            const lngKosong = loc.lng === '' || loc.lng === undefined || loc.lng === null;
            if (namaKosong && latKosong && lngKosong) continue;

            const lat = parseFloat(loc.lat);
            const lng = parseFloat(loc.lng);
            if (namaKosong || isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
                toast.error(`Lokasi "${loc.nama || '(tanpa nama)'}" tidak valid. Nama wajib diisi, Latitude -90 s/d 90, Longitude -180 s/d 180.`);
                return;
            }
            validLocations.push({ nama: String(loc.nama).trim(), lat, lng });
        }

        this._savingSystem = true;
        this._showSaveLoading();
        try {
            await api.saveSettingsBulk({
                face_recognition:  faceRecognition  ? String(faceRecognition.checked)  : 'false',
                face_recognition_mode: (document.getElementById('setting-face-mode-static') || {}).checked ? 'static' : 'video',
                location_tracking: locationTracking ? String(locationTracking.checked) : 'true',
                cuti_tahunan_aktif: cutiTahunan     ? String(cutiTahunan.checked)      : 'true',
                jadwal_jaga_operator_lock: jjoLock ? String(jjoLock.checked) : 'false',
                ...(jjoLockBaru ? { jadwal_jaga_operator_lock_at: String(Date.now()) } : {}),
                location_radius:   locationRadius   ? locationRadius.value             : '100',
                office_locations:  JSON.stringify(validLocations),
            });
            this._jjoLockPrev = !!(jjoLock && jjoLock.checked);
            this._saveHasil = 'ok';
            toast.success('Pengaturan sistem berhasil disimpan!');
        } catch (error) {
            this._saveHasil = 'fail';
            console.error('Error saving system settings:', error);
            toast.error('Gagal menyimpan pengaturan sistem');
        } finally {
            this._savingSystem = false;
            this._hideSaveLoading();
        }
    },

    // ── Kelola beberapa lokasi kantor (Kantor Pusat, Unit SPAM, dst) ──
    renderOfficeLocations() {
        const container = document.getElementById('office-locations-list');
        if (!container) return;

        if (this.officeLocations.length === 0) {
            this.officeLocations.push({ nama: 'Kantor Pusat', lat: '', lng: '' });
        }

        container.innerHTML = this.officeLocations.map((loc, idx) => `
            <div class="st-loc-row">
                <div class="st-loc-top">
                    <span class="st-loc-badge"><i class="fas fa-building"></i> Lokasi ${idx + 1}</span>
                    <span class="st-loc-actions">
                        <button type="button" class="st-btn st-btn-detect" onclick="settings.detectLocationForRow(${idx})"><i class="fas fa-crosshairs"></i> Deteksi Lokasi Saya</button>
                        ${this.officeLocations.length > 1 ? `<button type="button" class="st-btn st-btn-del" title="Hapus lokasi" onclick="settings.removeOfficeLocationRow(${idx})"><i class="fas fa-trash"></i></button>` : ''}
                    </span>
                </div>
                <div class="st-loc-fields">
                    <label class="st-f st-f-wide"><span>Nama Lokasi</span>
                        <input type="text" class="office-loc-nama" data-idx="${idx}" value="${loc.nama || ''}" placeholder="Kantor Pusat / Unit SPAM A"></label>
                    <label class="st-f"><span>Latitude</span>
                        <input type="text" class="office-loc-lat" data-idx="${idx}" value="${loc.lat || ''}" placeholder="-2.417000"></label>
                    <label class="st-f"><span>Longitude</span>
                        <input type="text" class="office-loc-lng" data-idx="${idx}" value="${loc.lng || ''}" placeholder="115.216000"></label>
                </div>
            </div>
        `).join('');
        this._renderOfficeSummary();
    },

    // Ringkasan di kartu Lokasi Kantor (daftar lengkap ada di modal "Kelola Koordinat")
    _renderOfficeSummary() {
        const el = document.getElementById('office-locations-summary');
        if (!el) return;
        const esc = (v) => this._hlEsc(v);
        const daftar = this.officeLocations.filter(l => (l.nama && String(l.nama).trim()) || l.lat || l.lng);
        if (!daftar.length) { el.innerHTML = '<span class="st-loc-empty">Belum ada lokasi kantor.</span>'; return; }
        el.innerHTML = `<span class="st-loc-count">${daftar.length} lokasi terdaftar</span>` + daftar.map(l => {
            const lengkap = String(l.lat || '').trim() && String(l.lng || '').trim();
            return `<span class="st-loc-chip${lengkap ? '' : ' warn'}" title="${lengkap ? '' : 'Koordinat belum lengkap'}"><i class="fas ${lengkap ? 'fa-location-dot' : 'fa-triangle-exclamation'}"></i> ${esc(l.nama || 'Tanpa nama')}</span>`;
        }).join('');
    },

    openOfficeModal() {
        const m = document.getElementById('st-office-modal');
        if (!m) return;
        this.renderOfficeLocations();
        m.style.display = 'flex';
        if (!this._officeEsc) {
            this._officeEsc = (e) => { if (e.key === 'Escape') this.closeOfficeModal(); };
            document.addEventListener('keydown', this._officeEsc);
        }
        const first = m.querySelector('.office-loc-nama');
        if (first) first.focus();
    },

    closeOfficeModal() {
        const m = document.getElementById('st-office-modal');
        if (!m) return;
        this._syncOfficeLocationsFromDOM();
        m.style.display = 'none';
        this._renderOfficeSummary();
    },

    // Baca ulang nilai dari input yang sedang tampil ke this.officeLocations,
    // supaya perubahan yang belum disimpan tidak hilang saat baris
    // ditambah/dihapus/dideteksi.
    _syncOfficeLocationsFromDOM() {
        document.querySelectorAll('.office-loc-nama').forEach(el => {
            const idx = parseInt(el.dataset.idx, 10);
            if (this.officeLocations[idx]) this.officeLocations[idx].nama = el.value;
        });
        document.querySelectorAll('.office-loc-lat').forEach(el => {
            const idx = parseInt(el.dataset.idx, 10);
            if (this.officeLocations[idx]) this.officeLocations[idx].lat = el.value;
        });
        document.querySelectorAll('.office-loc-lng').forEach(el => {
            const idx = parseInt(el.dataset.idx, 10);
            if (this.officeLocations[idx]) this.officeLocations[idx].lng = el.value;
        });
    },

    addOfficeLocationRow() {
        this._syncOfficeLocationsFromDOM();
        this.officeLocations.push({ nama: '', lat: '', lng: '' });
        this.renderOfficeLocations();
    },

    removeOfficeLocationRow(idx) {
        this._syncOfficeLocationsFromDOM();
        this.officeLocations.splice(idx, 1);
        this.renderOfficeLocations();
    },

    // Deteksi lokasi saat ini sebagai koordinat untuk 1 baris tertentu
    detectLocationForRow(idx) {
        if (!navigator.geolocation) {
            toast.error('Browser tidak mendukung geolokasi');
            return;
        }
        this._syncOfficeLocationsFromDOM();
        toast.info('Mendeteksi lokasi...');
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                if (!this.officeLocations[idx]) return;
                this.officeLocations[idx].lat = pos.coords.latitude.toFixed(6);
                this.officeLocations[idx].lng = pos.coords.longitude.toFixed(6);
                this.renderOfficeLocations();
                toast.success('Lokasi berhasil dideteksi!');
            },
            () => { toast.error('Gagal mendeteksi lokasi. Pastikan izin lokasi diaktifkan.'); },
            { enableHighAccuracy: true, timeout: 10000 }
        );
    }
};

// Global init function
window.initSettings = () => {
    settings.init();
};

// Expose settings object
window.settings = settings;

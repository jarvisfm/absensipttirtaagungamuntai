/**
 * Portal Karyawan - Main JavaScript
 * Utility functions and shared functionality
 */

// Storage Manager
const storage = {
    get(key, defaultValue = null) {
        try {
            const item = localStorage.getItem(key);
            return item ? JSON.parse(item) : defaultValue;
        } catch (e) {
            return defaultValue;
        }
    },

    set(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (e) {
            return false;
        }
    },

    remove(key) {
        localStorage.removeItem(key);
    },

    clear() {
        localStorage.clear();
    }
};

// Toast Notification System
const toast = {
    container: null,

    init() {
        this.container = document.getElementById('toast-container');
    },

    show(message, type = 'info', title = '', duration = 3000) {
        if (!this.container) this.init();

        const icons = {
            success: 'fa-check-circle',
            error: 'fa-times-circle',
            warning: 'fa-exclamation-triangle',
            info: 'fa-info-circle'
        };

        const titles = {
            success: 'Berhasil',
            error: 'Error',
            warning: 'Peringatan',
            info: 'Info'
        };

        const toastEl = document.createElement('div');
        toastEl.className = `toast ${type}${duration === 0 ? ' toast-sticky' : ''}`;
        toastEl.innerHTML = `
            <div class="toast-icon">
                <i class="fas ${icons[type]}"></i>
            </div>
            <div class="toast-content">
                <div class="toast-title">${title || titles[type]}</div>
                <div class="toast-message">${message}</div>
            </div>
            <button class="toast-close" onclick="this.parentElement.remove()">
                <i class="fas fa-times"></i>
            </button>
        `;

        this.container.appendChild(toastEl);

        // duration 0 = menetap: tidak hilang sendiri, hanya hilang saat tombol "x" ditekan.
        if (duration === 0) return;

        // Auto remove
        setTimeout(() => {
            toastEl.style.opacity = '0';
            toastEl.style.transform = 'translateX(100%)';
            setTimeout(() => toastEl.remove(), 300);
        }, duration);
    },

    // Buang notifikasi menetap (duration 0) yang masih tampil - mis. saat user mencoba login lagi.
    clearSticky() {
        if (!this.container) this.init();
        if (this.container) this.container.querySelectorAll('.toast-sticky').forEach(t => t.remove());
    },

    success(message, title) {
        this.show(message, 'success', title);
    },

    error(message, title) {
        this.show(message, 'error', title);
    },

    warning(message, title) {
        this.show(message, 'warning', title);
    },

    info(message, title) {
        this.show(message, 'info', title);
    }
};

// Modal generik untuk minta alasan/catatan WAJIB DIISI sebelum konfirmasi
// aksi tertentu (dipakai izin.js/cuti.js untuk tombol "Batalkan
// Pengajuan" - pengganti prompt() bawaan browser yang tampilannya kurang
// bagus/tidak konsisten dengan desain app). SENGAJA dibuat dinamis lewat
// JS (elemen di-inject ke document.body saat dipakai, mengikuti pola yang
// sama seperti toast di atas) supaya TIDAK perlu utak-atik markup
// index.html yang sudah besar. Style memakai class .modal-overlay/
// .modal-container yang sudah ada di modal.css supaya tampilannya
// konsisten dengan modal-modal lain di app. Pemakaian:
//   const alasan = await confirmReasonModal.show({ title, message, placeholder, confirmText });
//   if (alasan === null) return; // user membatalkan
const confirmReasonModal = {
    _resolve: null,
    _overlay: null,

    show({ title = 'Konfirmasi', message = '', placeholder = 'Tulis alasan di sini...', confirmText = 'Lanjutkan', confirmDanger = true } = {}) {
        this._close(null); // jaga-jaga ada instance lama masih terbuka (dobel klik dsb)

        return new Promise((resolve) => {
            this._resolve = resolve;

            const overlay = document.createElement('div');
            overlay.className = 'modal-overlay';
            overlay.innerHTML = `
                <div class="modal-container" style="max-width:420px;width:92%;">
                    <div style="padding:1.5rem;">
                        <h3 style="margin-bottom:0.5rem;font-size:1.05rem;color:var(--text-primary);">${title}</h3>
                        ${message ? `<p style="color:var(--text-muted);font-size:0.85rem;margin-bottom:1rem;line-height:1.5;">${message}</p>` : ''}
                        <textarea id="confirm-reason-modal-input" rows="3" placeholder="${placeholder}" style="width:100%;resize:vertical;"></textarea>
                        <div id="confirm-reason-modal-error" style="display:none;color:var(--color-danger,#EF4444);font-size:0.78rem;margin-top:6px;"></div>
                        <div style="display:flex;gap:8px;margin-top:1.25rem;">
                            <button type="button" id="confirm-reason-modal-cancel" style="flex:1;background:none;border:1px solid var(--border-color);color:var(--text-muted);padding:10px;border-radius:8px;cursor:pointer;font-weight:500;">Batal</button>
                            <button type="button" id="confirm-reason-modal-ok" style="flex:1;background:${confirmDanger ? '#DC2626' : 'var(--color-primary)'};color:#fff;border:none;padding:10px;border-radius:8px;cursor:pointer;font-weight:600;">${confirmText}</button>
                        </div>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
            this._overlay = overlay;

            const textarea = overlay.querySelector('#confirm-reason-modal-input');
            const errorEl = overlay.querySelector('#confirm-reason-modal-error');
            setTimeout(() => textarea.focus(), 50);

            const submit = () => {
                const val = textarea.value.trim();
                if (!val) {
                    errorEl.textContent = 'Alasan wajib diisi';
                    errorEl.style.display = 'block';
                    textarea.focus();
                    return;
                }
                this._close(val);
            };

            overlay.querySelector('#confirm-reason-modal-ok').onclick = submit;
            overlay.querySelector('#confirm-reason-modal-cancel').onclick = () => this._close(null);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) this._close(null); });
            textarea.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
                if (e.key === 'Escape') this._close(null);
            });
        });
    },

    _close(value) {
        if (this._overlay) { this._overlay.remove(); this._overlay = null; }
        if (this._resolve) { const r = this._resolve; this._resolve = null; r(value); }
    }
};

// Date & Time Utilities
const dateTime = {
    // ===== Sinkronisasi jam SERVER (bukan jam HP) =====
    // Supaya karyawan tidak bisa mengakali absen dengan mengubah setting
    // jam/tanggal di HP-nya, jam yang ditampilkan & yang dipakai untuk
    // mencatat absen di sini TIDAK diambil langsung dari `new Date()`
    // (yang selalu ikut jam HP), tapi disinkronkan sekali ke jam server
    // Google Apps Script, lalu dihitung maju pakai performance.now() -
    // yaitu jam monoton bawaan browser yang TIDAK terpengaruh sama sekali
    // walau user mengubah jam/tanggal sistem HP-nya di tengah sesi.
    _serverTimeAtSync: null, // epoch ms dari server saat sync terakhir
    _perfAtSync: null,       // performance.now() pada saat sync itu

    async init() {
        await this._sync();
        // Sinkron ulang tiap 5 menit - jaga-jaga ada sedikit drift jam
        // internal browser kalau sesi dibiarkan terbuka lama.
        setInterval(() => this._sync(), 5 * 60 * 1000);
    },

    async _sync() {
        try {
            const result = await api.getServerTime();
            if (result && result.success && result.data && result.data.timestamp) {
                this._serverTimeAtSync = result.data.timestamp;
                this._perfAtSync = performance.now();
            }
        } catch (e) {
            // Gagal sync (offline, dll) - biarkan, now() otomatis fallback
            // ke jam HP selama belum pernah berhasil sync sama sekali.
            console.error('Gagal sinkronisasi jam server:', e);
        }
    },

    /**
     * Jam SEKARANG yang terpercaya (mengikuti server, bukan jam HP).
     * Kalau belum pernah berhasil sync (mis. baru buka app & masih
     * loading), fallback sementara ke jam HP supaya UI tetap jalan -
     * begitu sync pertama selesai, otomatis pindah ke jam server.
     */
    now() {
        let d;
        if (this._serverTimeAtSync === null) {
            d = new Date();
        } else {
            const elapsed = performance.now() - this._perfAtSync;
            d = new Date(this._serverTimeAtSync + elapsed);
        }
        // Penanda: Date ini berasal dari "jam sekarang" aplikasi, sehingga
        // formatDate()/formatTime() WAJIB menampilkannya dalam WITA.
        // Date lain (tanggal izin, cuti, dst) tetap diformat seperti semula.
        d.__wita = true;
        return d;
    },

    // ===== Zona waktu aplikasi: SELALU WITA (Asia/Makassar, UTC+8) =====
    // Kantor pusat & seluruh jadwal shift memakai WITA. Sebelumnya jam,
    // tanggal, sapaan & jam absen dibaca lewat getHours()/toLocaleTimeString()
    // tanpa timeZone, sehingga ikut zona waktu HP. Karyawan yang HP-nya
    // disetel WIB/WIT (mis. operator Paminggir) melihat jam beda 1 jam dari
    // kantor, dan jam absennya ikut salah. Semua yang menyangkut "jam
    // sekarang" sekarang dikunci ke WITA lewat konstanta & helper ini.
    TZ: 'Asia/Makassar',
    TZ_LABEL: 'WITA',

    /**
     * Pecah sebuah Date jadi komponen jam dinding WITA:
     * { year, month (1-12), day, hour, minute, second, weekday (0=Minggu) }
     * Tidak bergantung pada zona waktu HP. Default: jam sekarang.
     */
    getWitaParts(date) {
        const d = date ? new Date(date) : this.now();
        if (!this._witaFmt) {
            this._witaFmt = new Intl.DateTimeFormat('en-GB', {
                timeZone: this.TZ,
                year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', second: '2-digit',
                weekday: 'short', hourCycle: 'h23'
            });
        }
        const map = {};
        this._witaFmt.formatToParts(d).forEach(p => { map[p.type] = p.value; });
        const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
        return {
            year: parseInt(map.year, 10),
            month: parseInt(map.month, 10),
            day: parseInt(map.day, 10),
            hour: parseInt(map.hour, 10) % 24,
            minute: parseInt(map.minute, 10),
            second: parseInt(map.second, 10),
            weekday: WD[map.weekday]
        };
    },

    formatDate(date, format = 'full') {
        const d = date ? new Date(date) : this.now();
        const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
            'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

        // "Sekarang" (tanpa argumen / hasil dateTime.now()) -> komponen WITA.
        // Tanggal lain (tanggal izin, cuti, dst) -> perilaku lama, tidak diubah.
        let dow, day, monthIdx, year;
        if (!date || (date instanceof Date && date.__wita)) {
            const w = this.getWitaParts(d);
            dow = w.weekday; day = w.day; monthIdx = w.month - 1; year = w.year;
        } else {
            dow = d.getDay(); day = d.getDate(); monthIdx = d.getMonth(); year = d.getFullYear();
        }
        const dayName = days[dow];
        const month = months[monthIdx];

        if (format === 'full') {
            return `${dayName}, ${day} ${month} ${year}`;
        } else if (format === 'short') {
            return `${day} ${months[monthIdx].substring(0, 3)} ${year}`;
        } else if (format === 'day') {
            return dayName;
        }
        return `${day}/${monthIdx + 1}/${year}`;
    },

    formatTime(date) {
        const d = date ? new Date(date) : this.now();
        // "Sekarang" -> paksa WITA (ini yang tersimpan sebagai jam absen).
        // Date lain -> perilaku lama.
        if (!date || (date instanceof Date && date.__wita)) {
            return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: this.TZ });
        }
        return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    },

    formatDateTime(date) {
        return `${this.formatDate(date)} ${this.formatTime(date)}`;
    },

    getCurrentTime() {
        return this.now().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZone: this.TZ
        });
    },

    getCurrentDate() {
        return this.formatDate(this.now());
    },

    getLocalDate() {
        // Returns YYYY-MM-DD tanggal WITA (bukan UTC, bukan zona waktu HP)
        const w = this.getWitaParts(this.now());
        return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
    },

    getGreeting() {
        const hour = this.getWitaParts(this.now()).hour;
        if (hour < 11) return 'Selamat Pagi';
        if (hour < 15) return 'Selamat Siang';
        if (hour < 18) return 'Selamat Sore';
        return 'Selamat Malam';
    },

    calculateDuration(start, end) {
        const startTime = new Date(`2000-01-01 ${start}`);
        const endTime = new Date(`2000-01-01 ${end}`);
        const diff = endTime - startTime;

        const hours = Math.floor(diff / 3600000);
        const minutes = Math.floor((diff % 3600000) / 60000);

        return `${hours}j ${minutes}m`;
    }
};

// Form Utilities
const formUtils = {
    serialize(form) {
        const formData = new FormData(form);
        const data = {};
        for (let [key, value] of formData.entries()) {
            data[key] = value;
        }
        return data;
    },

    validate(form) {
        const inputs = form.querySelectorAll('input[required], textarea[required], select[required]');
        let isValid = true;

        inputs.forEach(input => {
            if (!input.value.trim()) {
                isValid = false;
                input.classList.add('error');
                input.addEventListener('input', () => input.classList.remove('error'), { once: true });
            }
        });

        return isValid;
    },

    clear(form) {
        form.reset();
        form.querySelectorAll('.error').forEach(el => el.classList.remove('error'));
    }
};

// Animation Utilities
const animations = {
    fadeIn(element, duration = 300) {
        element.style.opacity = '0';
        element.style.display = 'block';
        element.style.transition = `opacity ${duration}ms ease`;

        requestAnimationFrame(() => {
            element.style.opacity = '1';
        });
    },

    fadeOut(element, duration = 300) {
        element.style.transition = `opacity ${duration}ms ease`;
        element.style.opacity = '0';

        setTimeout(() => {
            element.style.display = 'none';
        }, duration);
    },

    slideDown(element, duration = 300) {
        element.style.maxHeight = '0';
        element.style.overflow = 'hidden';
        element.style.transition = `max-height ${duration}ms ease`;

        requestAnimationFrame(() => {
            element.style.maxHeight = element.scrollHeight + 'px';
        });
    }
};

// Initialize default data
function initializeData() {
    // Company settings
    if (!storage.get('company')) {
        storage.set('company', {
            name: 'Portal Karyawan',
            logo: ''
        });
    }

    // Shifts
    if (!storage.get('shifts')) {
        storage.set('shifts', [
            { id: 1, name: 'Pagi', startTime: '08:00', endTime: '17:00' },
            { id: 2, name: 'Siang', startTime: '14:00', endTime: '23:00' },
            { id: 3, name: 'Malam', startTime: '23:00', endTime: '08:00' }
        ]);
    }

    // Dummy attendance data
    if (!storage.get('attendance')) {
        storage.set('attendance', [
            { date: '2026-03-06', shift: 'Pagi', clockIn: '07:55', clockOut: '17:15', status: 'ontime' },
            { date: '2026-03-05', shift: 'Pagi', clockIn: '08:10', clockOut: '17:05', status: 'late' },
            { date: '2026-03-04', shift: 'Pagi', clockIn: '07:50', clockOut: '17:20', status: 'ontime' }
        ]);
    }

    // Dummy jurnal data
    if (!storage.get('jurnals')) {
        storage.set('jurnals', [
            {
                date: '2026-03-06',
                tasks: 'Mengerjakan fitur dashboard, meeting dengan tim development',
                achievements: 'Selesai membuat komponen chart',
                obstacles: 'Kendala pada integrasi API',
                plan: 'Melanjutkan integrasi API'
            },
            {
                date: '2026-03-05',
                tasks: 'Fix bug pada modul absensi, update UI',
                achievements: 'Bug fixed',
                obstacles: '',
                plan: 'Testing'
            }
        ]);
    }

    // Dummy leave data
    if (!storage.get('leaves')) {
        storage.set('leaves', [
            {
                id: 1,
                type: 'annual',
                typeLabel: 'Cuti Tahunan',
                startDate: '2026-03-15',
                endDate: '2026-03-17',
                duration: 3,
                reason: 'Liburan keluarga',
                status: 'pending',
                appliedAt: '2026-03-01'
            },
            {
                id: 2,
                type: 'sick',
                typeLabel: 'Cuti Sakit',
                startDate: '2026-02-20',
                endDate: '2026-02-20',
                duration: 1,
                reason: 'Demam dan flu',
                status: 'approved',
                appliedAt: '2026-02-19'
            },
            {
                id: 3,
                type: 'important',
                typeLabel: 'Cuti Penting',
                startDate: '2026-02-10',
                endDate: '2026-02-10',
                duration: 1,
                reason: 'Urusan keluarga',
                status: 'rejected',
                appliedAt: '2026-02-08'
            }
        ]);
    }

    // Dummy izin data
    if (!storage.get('izin')) {
        storage.set('izin', []);
    }
}


// Update company name in UI
function updateCompanyUI() {
    // Kalau localStorage belum punya data 'company' sama sekali (device/sesi
    // browser baru, sebelum syncCompanyFromServer() berhasil), JANGAN timpa
    // teks & ikon default yang sudah ada di HTML (nama perusahaan asli +
    // ikon fa-building/fa-infinity) dengan fallback generik "Portal Karyawan".
    // Inilah penyebab logo & judul kelihatan beda antara HP & komputer:
    // di HP, sync ke server (Apps Script) belum selesai saat halaman dibuka,
    // jadi sempat kelihatan versi generik ini. Dengan dibiarkan, tampilan
    // awal akan selalu konsisten dengan HTML sampai data asli datang.
    const cached = storage.get('company', null);
    if (!cached) return;
    const company = cached;

    const elements = {
        'login-company-name': company.name,
        'footer-company': company.name,
        'sidebar-brand': company.name.substring(0, 10)
    };

    Object.entries(elements).forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    });

    document.title = company.name;

    // Update logo (sidebar & halaman login) jika Logo URL diisi
    if (company.logo) {
        const sidebarLogo = document.querySelector('.sidebar-logo');
        if (sidebarLogo) {
            let img = sidebarLogo.querySelector('img.company-logo-img');
            if (!img) {
                img = document.createElement('img');
                img.className = 'company-logo-img';
                img.style.cssText = 'width:28px;height:28px;border-radius:6px;object-fit:cover;flex-shrink:0;';
                sidebarLogo.insertBefore(img, sidebarLogo.firstChild);
            }
            img.src = company.logo;
            img.alt = company.name;
            const icon = sidebarLogo.querySelector('i.fa-infinity');
            if (icon) icon.style.display = 'none';
        }

        const logoCore = document.querySelector('.logo-core');
        if (logoCore) {
            let img = logoCore.querySelector('img.company-logo-img');
            if (!img) {
                img = document.createElement('img');
                img.className = 'company-logo-img';
                img.style.cssText = 'width:100%;height:100%;border-radius:50%;object-fit:cover;';
                logoCore.appendChild(img);
            }
            img.src = company.logo;
            img.alt = company.name;
            const icon = logoCore.querySelector('i.fa-building');
            if (icon) icon.style.display = 'none';
        }
    }
}

// Sinkronkan nama & logo perusahaan dari server (Apps Script),
// supaya konsisten di semua device, bukan cuma localStorage browser ini.
async function syncCompanyFromServer() {
    try {
        const res = await api.getSettings();
        if (res && res.success && res.data) {
            const name = res.data.company_name;
            const logo = res.data.company_logo;
            if (name || logo) {
                const current = storage.get('company', { name: 'Portal Karyawan', logo: '' });
                storage.set('company', {
                    name: name || current.name,
                    logo: (logo !== undefined && logo !== null) ? logo : current.logo
                });
                updateCompanyUI();
            }
        }
    } catch (e) {
        console.error('Gagal sinkronisasi company settings dari server:', e);
    }
}

// DOM Ready
function onDOMReady(callback) {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', callback);
    } else {
        callback();
    }
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    initializeData();
    // Nama & logo perusahaan sekarang hardcode langsung di index.html,
    // jadi updateCompanyUI()/syncCompanyFromServer() sengaja tidak dipanggil
    // lagi di sini supaya tidak menimpanya dengan data dari Settings.

    // Sinkronkan jam ke SERVER (Google Apps Script), bukan jam HP - supaya
    // karyawan tidak bisa mengakali absen dengan mengubah setting jam di
    // HP-nya. Lihat komentar di dateTime._sync() untuk detailnya.
    dateTime.init();

    // Update time display
    const timeEl = document.getElementById('current-time');
    if (timeEl) {
        setInterval(() => {
            const now = dateTime.now();
            const time = timeEl.querySelector('.time');
            const date = timeEl.querySelector('.date');
            if (time) time.textContent = dateTime.formatTime(now);
            if (date) date.textContent = dateTime.formatDate(now);
        }, 1000);
    }

    // Ukur tinggi asli top-bar (yang di mobile posisinya "fixed") dan
    // simpan ke CSS variable --mobile-topbar-height, supaya padding-top
    // konten halaman selalu pas mengikuti tinggi top-bar sesungguhnya
    // di perangkat masing-masing (bukan angka tebakan yang bisa
    // menyebabkan konten ketutupan/terpotong di beberapa HP).
    const syncMobileTopbarHeight = () => {
        const topBar = document.querySelector('.top-bar');
        if (!topBar) return;
        const height = topBar.offsetHeight;
        if (height > 0) {
            document.documentElement.style.setProperty('--mobile-topbar-height', `${height}px`);
        }
    };
    syncMobileTopbarHeight();
    window.addEventListener('resize', syncMobileTopbarHeight);
    window.addEventListener('orientationchange', syncMobileTopbarHeight);
    // Notifikasi bisa bikin top-bar berubah tinggi (mis. badge muncul),
    // dan konten top-bar juga baru terisi setelah data user/notifikasi
    // selesai dimuat, jadi ukur ulang beberapa saat setelah halaman siap.
    setTimeout(syncMobileTopbarHeight, 500);
    setTimeout(syncMobileTopbarHeight, 1500);
    if (window.ResizeObserver) {
        const topBar = document.querySelector('.top-bar');
        if (topBar) new ResizeObserver(syncMobileTopbarHeight).observe(topBar);
    }
});

// Export for other modules
window.storage = storage;
window.toast = toast;
window.confirmReasonModal = confirmReasonModal;
window.dateTime = dateTime;
window.formUtils = formUtils;
window.animations = animations;
window.updateCompanyUI = updateCompanyUI;
window.onDOMReady = onDOMReady;

// Tombol "kembali ke atas" - berlaku di semua halaman (bukan cuma Data
// Karyawan), karena yang discroll bukan <body> tapi div.page-content (lihat
// router.js). Muncul begitu sudah scroll agak jauh, klik = scroll halus ke
// atas. Dipasang sekali dan tetap nempel walau halaman SPA-nya gonta-ganti
// (.page-content adalah container tetap, isinya saja yang diganti router).
function initBackToTopButton() {
    const btn = document.getElementById('back-to-top-btn');
    const container = document.getElementById('page-content');
    if (!btn) return;

    // [TAMBAHAN] Dipakai di toggleVisibility() di bawah - lihat catatan
    // lengkap di CSS #refresh-page-btn.shifted (main.css).
    const refreshBtn = document.getElementById('refresh-page-btn');

    const SHOW_AFTER_PX = 300;

    // Struktur CSS app ini pakai min-height (bukan height tetap) di
    // .app-container/.main-content, jadi kalau isi halaman lebih panjang
    // dari layar, yang benar-benar discroll itu seluruh window/document,
    // BUKAN div #page-content (walau CSS-nya overflow-y:auto, dia baru
    // jadi elemen yang scroll kalau tinggi kontennya kebetulan melebihi
    // tinggi parent yang benar-benar dibatasi vh). Supaya aman di kedua
    // kemungkinan, pantau & scroll-kan dua-duanya sekaligus.
    const getScrollTop = () => Math.max(
        window.scrollY || document.documentElement.scrollTop || 0,
        container ? container.scrollTop : 0
    );
    const toggleVisibility = () => {
        const scrolled = getScrollTop() > SHOW_AFTER_PX;
        btn.classList.toggle('show', scrolled);
        // [TAMBAHAN] Geser tombol refresh supaya menempati posisi tombol
        // "kembali ke atas" selagi tombol itu tidak tampil, dan geser lagi
        // ke samping begitu tombol "kembali ke atas" muncul - lihat
        // catatan lengkap di CSS #refresh-page-btn.shifted (main.css).
        if (refreshBtn) refreshBtn.classList.toggle('shifted', scrolled);
    };

    window.addEventListener('scroll', toggleVisibility, { passive: true });
    if (container) container.addEventListener('scroll', toggleVisibility, { passive: true });
    toggleVisibility();

    btn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (container) container.scrollTo({ top: 0, behavior: 'smooth' });
    });
}
document.addEventListener('DOMContentLoaded', initBackToTopButton);

// Tombol "refresh halaman" - alternatif buat swipe-to-refresh/refresh
// browser. Router (lihat router.js) sudah menyimpan halaman aktif ke
// storage ('currentPage') dan membacanya balik saat load, jadi reload
// biasa otomatis kembali ke halaman yang sama, bukan balik ke Dashboard.
function initRefreshPageButton() {
    const btn = document.getElementById('refresh-page-btn');
    if (!btn) return;

    btn.addEventListener('click', () => {
        btn.disabled = true;
        btn.classList.add('spinning');
        window.location.reload();
    });
}
document.addEventListener('DOMContentLoaded', initRefreshPageButton);

// Siapkan Firebase Cloud Messaging (kalau firebaseConfig di
// push-notifications.js sudah diisi - kalau belum, init() diam saja/tidak
// melakukan apa-apa). Ini CUMA menyiapkan listener pesan masuk; MEMINTA IZIN
// notifikasi & mendaftarkan perangkat baru dilakukan terpisah lewat tombol
// eksplisit "Aktifkan Notifikasi HP" di Edit Profil > Akun (lihat auth.js/
// profile.js) - supaya user yang memutuskan sendiri, bukan dikagetkan popup
// izin begitu buka app.
if (window.pushNotif) {
    document.addEventListener('DOMContentLoaded', () => pushNotif.init());
}

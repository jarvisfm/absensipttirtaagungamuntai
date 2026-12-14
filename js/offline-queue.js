/**
 * offline-queue.js — Antrean & sinkronisasi Absensi Offline.
 *
 * Alur singkat:
 * 1. js/absensi.js memanggil offlineQueue.enqueueAttendance(payload) saat
 *    absen gagal terkirim karena TIDAK ADA KONEKSI (lihat integrasi di
 *    absensi.js saveAttendance()) - payload disimpan ke IndexedDB lewat
 *    offline-db.js, status 'pending'.
 * 2. Begitu perangkat online lagi (event 'online', Background Sync API,
 *    atau sekadar app dibuka/di-foreground-kan lagi), flushQueue() jalan:
 *    ambil SEMUA record 'pending' terurut FIFO, kirim SATU PER SATU ke
 *    Google Apps Script dengan JEDA (throttle) di antara tiap pengiriman.
 * 3. Begitu 1 record dikonfirmasi sukses oleh server (result.success),
 *    langsung dihapus dari IndexedDB. Kalau gagal karena jaringan, record
 *    itu dikembalikan ke 'pending' untuk dicoba lagi nanti. Kalau memang
 *    ditolak backend dengan alasan sah, ditandai 'failed' (berhenti
 *    diulang otomatis, TAPI TIDAK DIHAPUS - lihat offlineDB.getAllFailed()).
 *
 * KENAPA PERLU JEDA (poin 3 di permintaan): Google Sheets/Apps Script
 * Web App yang jadi backend aplikasi ini py kuota terbatas (sekitar 60
 * request/user/menit, dan ada batas eksekusi paralel per script). Kalau
 * banyak karyawan absen offline lalu HP-nya dapat sinyal BERSAMAAN (mis.
 * WiFi kantor baru nyala pagi hari), tiap HP yang langsung menembakkan
 * semua antreannya sekaligus TANPA jeda bisa membuat backend kebanjiran
 * request di detik yang sama. Makanya di sini SETIAP device:
 * - Mengirim SATU PER SATU (bukan sekaligus/paralel) - lihat flushQueue().
 * - Ada jeda tetap (DELAY_BETWEEN_MS) di antara tiap pengiriman.
 * - Ada jeda ACAK di awal (jitter, MAX_JITTER_MS) sebelum mulai sinkron -
 *   supaya kalaupun PULUHAN HP sama-sama baru online di detik yang sama,
 *   mereka tidak semua mulai menembak persis di detik yang sama juga.
 * Catatan jujur: ini menjaga SATU device supaya tidak boros kuota &
 * menyebar beban ANTAR-device, tapi tetap tidak 100% menjamin nol
 * lonjakan kalau device-nya sangat banyak sekaligus - backend
 * (Database.gs) sudah pakai LockService untuk kunci penulisan, jadi
 * skenario terburuknya adalah sinkron jadi lebih lambat/beberapa kali
 * gagal-lalu-dicoba-lagi, BUKAN data yang tertukar/rusak.
 *
 * Isomorphic (lihat catatan sama di offline-db.js) - dipakai dari halaman
 * utama MAUPUN dari dalam Service Worker (importScripts, lihat sw.js)
 * supaya Background Sync tetap bisa jalan walau app sedang tertutup.
 */

// Kirim 1 record ke Google Apps Script - fungsi berdiri sendiri (BUKAN
// bergantung ke api.js) supaya file ini tidak perlu importScripts('api.js')
// segala macam di dalam Service Worker (api.js banyak berisi hal yang
// cuma masuk akal di konteks halaman biasa). `record.apiBaseUrl` disimpan
// per-record SAAT enqueue (lihat enqueueAttendance() di bawah) - bukan
// dibaca dari konstanta terpisah - supaya kode ini tetap jalan normal
// walau dipanggil dari Service Worker yang tidak memuat js/api.js sama
// sekali.
function _offlineQueueSendToServer(record) {
    const {
        apiBaseUrl, localId, status, createdAt, attempts, lastError, leaseUntil, direct,
        ...rawPayload
    } = record;
    // [PERBAIKAN Sinkron Offline] Buang field yang KOSONG (null / undefined / ''). Payload absen dibuat
    // dari data halaman Absensi di HP; kalau halaman sempat dimuat saat offline, jam Masuk dsb di HP
    // kosong (null) padahal SUDAH tersimpan di server. Dulu nilai kosong itu ikut terkirim dan MENIMPA
    // data asli di server saat sinkron (mis. jam Masuk jadi hilang). Sekarang hanya field berisi yang dikirim.
    const cleanPayload = {};
    Object.keys(rawPayload).forEach((k) => {
        const v = rawPayload[k];
        if (v === null || v === undefined || v === '') return;
        cleanPayload[k] = v;
    });
    // PERBAIKAN: fetch TANPA batas waktu bisa menggantung selamanya di sinyal
    // lemah (HP "terhubung" tapi data tidak mengalir). Akibatnya flag
    // _isSyncing di bawah tidak pernah kembali false, dan SELURUH sinkron
    // berhenti sampai aplikasi ditutup - absen terlihat "tersimpan offline"
    // terus dan tidak pernah terkirim. Sekarang dibatasi 30 detik.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    return fetch(apiBaseUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain' },
        // offlineSync/offlineQueuedAt: penanda untuk backend bahwa absen ini
        // dibuat saat offline & baru dikirim sekarang (lihat Attendance.gs).
        body: JSON.stringify({ action: 'saveAttendance', ...cleanPayload, offlineSync: true, offlineQueuedAt: createdAt }),
        signal: controller.signal
    }).then((response) => response.text()).then((text) => JSON.parse(text))
      .finally(() => clearTimeout(timer));
    // Sengaja TIDAK menangkap error JSON.parse/fetch di sini - biarkan
    // lempar ke pemanggil (_sendOne di bawah), supaya dianggap error
    // transient (jaringan) dan di-retry, bukan diam-diam dianggap gagal.
}

const offlineQueue = {
    DELAY_BETWEEN_MS: 2000,  // jeda WAJIB antar-pengiriman per device -> maks ~30 request/menit, aman di bawah kuota ~60/menit dengan sisa ruang utk request lain (getServerTime, dsb)
    MAX_JITTER_MS: 4000,     // jeda ACAK sebelum MULAI sinkron - sebar beban kalau banyak HP online bersamaan
    MAX_ATTEMPTS: 5,         // setelah sekian kali gagal jaringan, record tetap disimpan & dicoba lagi, tapi TIDAK lagi menahan record lain di belakangnya (dilewati). Tidak pernah dijadikan 'failed' hanya karena jaringan.
    // Penolakan server yang sifatnya SEMENTARA (server sibuk/antre) - bukan
    // penolakan sah. Dulu pesan seperti "Sistem sedang memproses absensi Anda
    // sebelumnya, coba lagi..." langsung membuat absen ditandai 'failed' dan
    // tidak pernah dicoba lagi.
    RETRYABLE_ERROR: /sedang memproses|coba lagi|sibuk|timeout|time out|quota|kuota|try again|too many|service invoked too many|exceeded|tidak tersedia|server error|invalid response/i,

    _retryTimer: null,
    _isSyncing: false, // mutex sederhana - cegah 2 pemicu (mis. event 'online' & interval berkala) jalan berbarengan dan saling tabrak

    // Dipanggil dari js/absensi.js saat absen gagal terkirim karena tidak
    // ada koneksi. `payload` = data absen APA ADANYA (sama seperti yang
    // biasa dikirim ke api.saveAttendance()).
    // [9 Nov 2026] opts.direct = TULIS-DULU (write-ahead): halaman Absensi
    // menyimpan absen ke sini SEBELUM mengirimnya ke server, lalu menghapusnya
    // (completeLocal) kalau sukses, atau melepasnya (releaseLocal) kalau jaringan
    // gagal. Jadi kalau app di-refresh/ditutup/pindah menu di tengah pengiriman
    // yang lambat, absennya TIDAK hilang - tetap ada di sini & disinkron nanti.
    async enqueueAttendance(payload, opts = {}) {
        const record = {
            ...payload,
            apiBaseUrl: (typeof API_BASE_URL !== 'undefined' && API_BASE_URL) ? API_BASE_URL : payload.apiBaseUrl
        };
        if (opts.direct) {
            return offlineDB.enqueue(record, {
                status: 'syncing', direct: true, leaseUntil: Date.now() + (opts.leaseMs || 60000)
            });
        }
        const localId = await offlineDB.enqueue(record);
        this._notifyChange();
        this._registerBackgroundSync();
        // Kalau ternyata sudah online lagi SAAT INI JUGA (mis. status
        // offline tadi cuma sekejap), langsung coba proses - tidak perlu
        // menunggu event 'online' yang belum tentu terpicu tepat waktu.
        if (opts.autoFlush !== false && (typeof navigator === 'undefined' || navigator.onLine !== false)) this.flushQueue();
        return localId;
    },

    // Pengiriman langsung sukses (atau ditolak server dengan alasan sah yang
    // sudah ditampilkan ke karyawan) -> record tidak perlu disinkron lagi.
    async completeLocal(localId) {
        try { await offlineDB.remove(localId); } catch (e) { /* abaikan */ }
        this._notifyChange();
    },

    // Pengiriman langsung gagal karena jaringan/server sibuk -> record TETAP
    // di antrean (jadi 'pending' biasa) untuk disinkron otomatis nanti.
    async releaseLocal(localId, errText) {
        try {
            await offlineDB.updateStatus(localId, 'pending', { leaseUntil: 0, direct: false, lastError: errText || null });
        } catch (e) { /* abaikan */ }
        this._notifyChange();
        this._registerBackgroundSync();
        if (typeof navigator === 'undefined' || navigator.onLine !== false) this.flushQueue();
    },

    // Semua absen yang belum selesai disinkron (termasuk yang sedang dikirim).
    async getPendingRecords() {
        try { return await offlineDB.getAllPending(); } catch (e) { return []; }
    },

    // Proses SELURUH antrean yang masih 'pending', satu per satu, dengan
    // jeda di antaranya (lihat penjelasan throttle di komentar file di
    // atas). `opts.noJitter` dipakai tombol "Sinkron Sekarang" manual di
    // UI (lihat _wireManualSyncButton() di bawah) supaya tidak perlu
    // menunggu jitter acak saat memang sengaja diminta user.
    // Mengembalikan: 'done' | 'busy' (sedang disinkron) | 'offline' | 'locked' (dipegang konteks lain, mis. Service Worker).
    async flushQueue(opts = {}) {
        if (this._isSyncing) return 'busy';
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';

        let status = 'done';
        this._isSyncing = true;
        try {
            // [9 Nov 2026] KUNCI LINTAS-KONTEKS (Web Locks): halaman, tab lain, dan
            // Service Worker (Background Sync) masing-masing punya flag _isSyncing
            // sendiri - dulu ketiganya bisa menyinkron antrean YANG SAMA bersamaan
            // dan mengirim absen yang sama 2-3x (baris absen dobel). Dengan kunci
            // ini cuma SATU konteks yang menyinkron pada satu waktu; yang lain
            // langsung keluar (ifAvailable) dan akan dicoba lagi pada pemicu berikutnya.
            const locks = (typeof navigator !== 'undefined') ? navigator.locks : null;
            if (locks && typeof locks.request === 'function') {
                await locks.request('taa-absensi-flush', { ifAvailable: true }, async (lock) => {
                    if (!lock) { status = 'locked'; return; }
                    await this._flushLocked(opts);
                });
            } else {
                await this._flushLocked(opts);
            }
        } catch (e) {
            // error tak terduga jangan sampai membuat _isSyncing nyangkut
        } finally {
            this._isSyncing = false;
            this._notifyChange();
        }
        return status;
    },

    // [PERBAIKAN Sinkron Offline] Absen dikirim lewat fetch langsung (bukan api.saveAttendance), jadi
    // cache riwayat di HP (api._attHistMemo, 45 detik) tidak ikut dibuang - Riwayat Absensi tetap
    // menampilkan data LAMA (tanpa absen yang baru disinkron). Dibuang di sini.
    _buangCacheKlien() {
        try { if (typeof api !== 'undefined' && api) api._attHistMemo = {}; } catch (e) { /* abaikan */ }
    },

    // Tunggu sampai antrean kosong (dipakai tombol "Sinkron Sekarang" saat proses dipegang Service Worker / proses lain).
    async waitDrained(maxMs) {
        const t0 = Date.now();
        while (Date.now() - t0 < (maxMs || 20000)) {
            await this._sleep(1500);
            const left = await this.getPendingCount().catch(() => 0);
            if (left === 0) return true;
        }
        return false;
    },

    async _flushLocked(opts) {
        if (!opts.noJitter) await this._sleep(Math.random() * this.MAX_JITTER_MS);

        let syncedCount = 0;
        let waitLease = 0;
        const pending = await offlineDB.getAllPending();
        for (const record of pending) {
            // Putus lagi di tengah jalan -> hentikan loop SEKARANG,
            // jangan paksa lanjut ke record berikutnya (kemungkinan
            // besar juga bakal gagal jaringan lagi, buang-buang waktu).
            if (typeof navigator !== 'undefined' && navigator.onLine === false) break;

            // [9 Nov 2026] Klaim atomik - kalau record ini sedang dikirim langsung
            // oleh halaman Absensi (tulis-dulu) atau konteks lain, JANGAN dikirim
            // lagi. Urutan FIFO dijaga: record di belakangnya tidak boleh mendahului.
            const claimed = await offlineDB.claim(record.localId, 45000);
            if (!claimed) {
                const fresh = await offlineDB.get(record.localId).catch(() => null);
                if (!fresh) continue; // sudah selesai/dihapus pihak lain
                if (fresh.status === 'syncing' && fresh.leaseUntil > Date.now()) {
                    waitLease = Math.max(waitLease, fresh.leaseUntil - Date.now());
                    break;
                }
                continue;
            }

            const outcome = await this._sendOne(claimed);
            if (outcome === 'ok') syncedCount++;
            if (outcome === 'network-error' || outcome === 'retry-later') break; // hentikan seluruh loop kali ini, coba lagi nanti (bukan lanjut ke record berikutnya)
            // outcome 'skip' = record ini sudah berkali-kali gagal jaringan: tetap disimpan,
            // tapi jangan menahan record lain di belakangnya.

            await this._sleep(this.DELAY_BETWEEN_MS); // THROTTLE - jeda wajib sebelum lanjut ke record berikutnya
        }
        if (syncedCount > 0 && typeof window !== 'undefined' && window.dispatchEvent) {
            window.dispatchEvent(new CustomEvent('offline-queue-synced', { detail: { count: syncedCount } }));
        }
        // [PERBAIKAN Sinkron Offline] Sinkron lewat Service Worker (Background Sync) berjalan tanpa
        // `window`, jadi halaman tidak pernah tahu absennya sudah terkirim (banner & tampilan tetap
        // "menunggu"). Kabari semua halaman yang terbuka lewat postMessage.
        if (syncedCount > 0 && typeof window === 'undefined' && typeof self !== 'undefined' && self.clients && self.clients.matchAll) {
            try {
                const cs = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
                cs.forEach((c) => c.postMessage({ type: 'offline-queue-synced', count: syncedCount }));
            } catch (e) { /* abaikan */ }
        }
        // Ada record yang masih "disewa" (dikirim langsung & mungkin tertinggal karena
        // app di-refresh): jadwalkan sinkron ulang begitu sewanya habis.
        if (waitLease > 0 && !this._retryTimer) {
            this._retryTimer = setTimeout(() => { this._retryTimer = null; this.flushQueue({ noJitter: true }); }, waitLease + 1000);
        }
    },

    // Kirim 1 record, balikin salah satu: 'ok' | 'failed' | 'network-error'.
    async _sendOne(record) {
        try {
            const result = await _offlineQueueSendToServer(record);
            if (result && result.success) {
                // [Poin 4 - Manajemen Data] Sukses dikonfirmasi server ->
                // langsung hapus dari IndexedDB supaya tidak menumpuk.
                await offlineDB.remove(record.localId);
                this._buangCacheKlien();
                return 'ok';
            }
            // Penolakan SEMENTARA (server sibuk/antre) - jangan dianggap gagal
            // permanen; kembalikan ke 'pending' & coba lagi di putaran berikutnya.
            const errText = String((result && result.error) || '');
            if (this.RETRYABLE_ERROR.test(errText)) {
                await offlineDB.updateStatus(record.localId, 'pending', { lastError: errText, leaseUntil: 0, direct: false });
                return 'retry-later';
            }
            // Ditolak backend dengan alasan SAH (bukan soal jaringan) -
            // misal "di luar radius kantor", sesi/userId tidak valid, dst.
            // Mengulang-ulang record ini tidak akan mengubah hasilnya, jadi
            // dihentikan (status 'failed') TAPI TIDAK DIHAPUS - supaya
            // datanya tidak hilang & bisa ditinjau manual kalau perlu
            // (lihat offlineDB.getAllFailed()).
            await offlineDB.updateStatus(record.localId, 'failed', {
                lastError: (result && result.error) || 'Ditolak server tanpa keterangan',
                leaseUntil: 0, direct: false
            });
            return 'failed';
        } catch (e) {
            // fetch() melempar (benar-benar tidak ada koneksi/timeout) atau
            // response bukan JSON valid - dianggap TRANSIENT (jaringan),
            // BUKAN penolakan sah. Coba lagi nanti, kecuali sudah melewati
            // batas percobaan (mencegah 1 record bermasalah bikin antrean
            // "macet" selamanya).
            // PERBAIKAN: error jaringan TIDAK PERNAH lagi mengubah absen jadi
            // 'failed' (dulu: setelah 5x gagal = dianggap gagal permanen dan
            // hilang dari antrean, padahal cuma sinyal jelek). Record tetap
            // 'pending'; setelah MAX_ATTEMPTS cuma dilewati supaya tidak
            // menahan record lain.
            const attempts = (record.attempts || 0) + 1;
            const lastError = String((e && e.message) || e);
            await offlineDB.updateStatus(record.localId, 'pending', { attempts, lastError, leaseUntil: 0, direct: false });
            return attempts >= this.MAX_ATTEMPTS ? 'skip' : 'network-error';
        }
    },

    _sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    },

    // Background Sync API HANYA didukung Chrome/Edge/Android - TIDAK ada
    // di Safari/iOS. Ini murni ENHANCEMENT (supaya sinkron bisa jalan
    // walau app sedang ditutup total, bukan cuma di-background-kan) -
    // jalur UTAMA tetap event 'online' + interval berkala di bawah, yang
    // jalan di SEMUA browser selama app-nya masih terbuka/di-foreground.
    _registerBackgroundSync() {
        try {
            if (typeof navigator !== 'undefined' && navigator.serviceWorker && typeof window !== 'undefined' && 'SyncManager' in window) {
                navigator.serviceWorker.ready
                    .then((reg) => reg.sync.register('sync-absensi'))
                    .catch(() => { /* browser tidak dukung/registrasi ditolak - abaikan, fallback online/interval tetap jalan */ });
            }
        } catch (e) { /* abaikan - lihat catatan di atas */ }
    },

    async getPendingCount() {
        return offlineDB.countPending();
    },

    // Absen yang DITOLAK server dengan alasan sah (mis. di luar radius).
    // Dulu diam-diam menghilang dari banner; sekarang ditampilkan supaya
    // karyawan tahu absennya tidak tercatat dan bisa mengajukan sanggahan.
    async getFailed() {
        try { return await offlineDB.getAllFailed(); } catch (e) { return []; }
    },

    async retryFailed() {
        const failed = await this.getFailed();
        for (const r of failed) {
            await offlineDB.updateStatus(r.localId, 'pending', { attempts: 0 });
        }
        this._notifyChange();
        return this.flushQueue({ noJitter: true });
    },

    async discardFailed() {
        const failed = await this.getFailed();
        for (const r of failed) await offlineDB.remove(r.localId);
        this._notifyChange();
    },

    // Kabari UI (badge "N absen menunggu sinkron" di halaman Absensi -
    // lihat index.html #offline-queue-banner) setiap kali antrean berubah.
    // Sengaja lewat CustomEvent (bukan pemanggilan langsung ke absensi.js)
    // supaya file ini tidak perlu tahu apa-apa soal absensi.js - dan tetap
    // aman dipanggil dari konteks Service Worker (tidak ada `window` di
    // sana, jadi otomatis di-skip, lihat pengecekan di bawah).
    _notifyChange() {
        if (typeof window === 'undefined' || !window.dispatchEvent) return;
        Promise.all([offlineDB.getAllPending().catch(() => []), this.getFailed()]).then(([all, failed]) => {
            // yang sedang dikirim langsung oleh halaman Absensi (direct) belum
            // dianggap "menunggu sinkron" - supaya badge tidak berkedip di tiap absen normal.
            const records = all.filter((r) => !r.direct);
            window.dispatchEvent(new CustomEvent('offline-queue-changed', { detail: { count: records.length, failed, records } }));
        });
    },

    // Banner merah untuk absen yang ditolak server (dibuat lewat JS supaya
    // index.html tidak perlu diubah).
    _renderFailed(failed) {
        if (typeof document === 'undefined') return;
        const banner = document.getElementById('offline-queue-banner');
        if (!banner) return;
        let box = document.getElementById('offline-queue-failed');
        if (!failed || !failed.length) { if (box) box.style.display = 'none'; return; }
        if (!box) {
            box = document.createElement('div');
            box.id = 'offline-queue-failed';
            box.style.cssText = 'background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;border-radius:10px;padding:12px 16px;margin-bottom:1rem;font-size:0.85rem;display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap;';
            banner.parentNode.insertBefore(box, banner.nextSibling);
        }
        const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const reason = esc(failed[0].lastError || 'Ditolak server');
        box.style.display = 'flex';
        box.innerHTML = `<span><i class="fas fa-triangle-exclamation"></i>
            <strong>${failed.length}</strong> absen offline GAGAL tercatat di server: ${reason}.</span>
            <span style="display:flex;gap:8px;">
                <button type="button" class="btn-secondary" id="offline-queue-retry-btn" style="white-space:nowrap;">Coba Lagi</button>
                <button type="button" class="btn-secondary" id="offline-queue-discard-btn" style="white-space:nowrap;">Tutup</button>
            </span>`;
        box.querySelector('#offline-queue-retry-btn').onclick = () => offlineQueue.retryFailed();
        box.querySelector('#offline-queue-discard-btn').onclick = () => offlineQueue.discardFailed();
    },

    _renderBadge(count, failed, records) {
        if (typeof document === 'undefined') return;
        if (failed !== undefined) this._renderFailed(failed);
        const banner = document.getElementById('offline-queue-banner');
        const countEl = document.getElementById('offline-queue-count');
        if (!banner) return;
        if (count > 0) {
            banner.style.display = 'flex';
            banner.style.flexWrap = 'wrap';
            if (countEl) countEl.textContent = count;
            this._renderDetail(banner, records);
        } else {
            banner.style.display = 'none';
        }
    },

    // [9 Nov 2026] Rincian absen yang menunggu sinkron (jenis + jam), supaya karyawan
    // tahu absennya TIDAK hilang dan tidak perlu absen ulang.
    _renderDetail(banner, records) {
        let box = document.getElementById('offline-queue-detail');
        if (!box) {
            box = document.createElement('div');
            box.id = 'offline-queue-detail';
            box.style.cssText = 'width:100%;font-size:0.8rem;line-height:1.5;';
            banner.appendChild(box);
        }
        const label = (r) => r.clockOut ? ['Pulang', r.clockOut]
            : r.breakEnd ? ['Selesai istirahat', r.breakEnd]
            : r.breakStart ? ['Istirahat', r.breakStart]
            : ['Masuk', r.clockIn];
        const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const items = (records || []).map((r) => { const l = label(r); return esc(l[0]) + ' ' + esc(l[1] || ''); });
        box.innerHTML = (items.length ? '<b>Tersimpan di HP Anda:</b> ' + items.join(' &bull; ') + '. ' : '') +
            'Absen ini <b>tidak hilang</b> - jangan absen ulang, tunggu tersinkron otomatis atau tekan "Sinkron Sekarang".';
    }
};

// ========== WIRING (halaman utama saja - otomatis di-skip di dalam
// Service Worker karena tidak ada `window`/`document` di sana) ==========
if (typeof window !== 'undefined') {
    // Jalur sinkron UTAMA - jalan di SEMUA browser (termasuk iOS Safari
    // yang tidak dukung Background Sync API sama sekali).
    window.addEventListener('online', () => offlineQueue.flushQueue());

    // Jaring pengaman: sebagian browser/koneksi flaky kadang tidak
    // memicu event 'online' dengan tepat. flushQueue() sendiri langsung
    // keluar kalau memang masih offline (lihat pengecekan di dalamnya),
    // jadi timer ini tidak boros walau app dibiarkan terbuka lama.
    setInterval(() => offlineQueue.flushQueue(), 60000);

    // Tangkap juga kasus "sempat offline & absen, app ditutup, dibuka
    // lagi setelah HP dapat sinyal" - baik saat halaman pertama dimuat
    // maupun saat tab kembali aktif dari background.
    window.addEventListener('DOMContentLoaded', () => {
        offlineQueue._notifyChange();
        offlineQueue.flushQueue();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') offlineQueue.flushQueue();
    });

    window.addEventListener('offline-queue-changed', (e) => offlineQueue._renderBadge(e.detail.count, e.detail.failed, e.detail.records));

    // Setelah absen offline benar-benar terkirim: kabari karyawan & segarkan
    // tampilan Absensi supaya absennya langsung terbaca (sebelumnya baru
    // terlihat setelah halaman dimuat ulang manual).
    window.addEventListener('offline-queue-synced', (e) => {
        try { if (window.toast) toast.success(`${e.detail.count} absen offline berhasil disinkronkan ke server`); } catch (err) { /* abaikan */ }
        // [PERBAIKAN Sinkron Offline] DULU di sini memanggil absensi.loadTodayAttendance() TANPA data
        // (parameter pageData kosong) - fungsi itu lalu mengosongkan data absen hari ini & status jadi
        // "belum absen" tanpa pernah membaca server lagi, sehingga setelah "Sinkron Sekarang" halaman
        // Absensi tampak seperti absennya tidak tersimpan. Sekarang halaman dimuat ulang utuh dari server
        // (sama seperti membuka menu Absensi), hanya kalau halaman Absensi sedang tampil.
        try {
            const el = document.getElementById('attendance-status');
            if (window.absensi && typeof absensi.init === 'function' && el && el.offsetParent !== null) {
                Promise.resolve(absensi.init()).catch(() => {});
            }
        } catch (err) { /* abaikan */ }
    });

    // Kabar dari Service Worker (sinkron saat app tertutup / di background) - perlakukan sama seperti sinkron di halaman.
    if (typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
        navigator.serviceWorker.addEventListener('message', (ev) => {
            if (!ev.data || ev.data.type !== 'offline-queue-synced') return;
            offlineQueue._buangCacheKlien();
            offlineQueue._notifyChange();
            window.dispatchEvent(new CustomEvent('offline-queue-synced', { detail: { count: ev.data.count || 1 } }));
        });
    }

    // Tombol "Sinkron Sekarang" manual di banner (lihat index.html
    // #offline-queue-sync-btn) - pakai noJitter supaya langsung jalan
    // begitu ditekan, tidak ikut menunggu delay acak.
    document.addEventListener('DOMContentLoaded', () => {
        const btn = document.getElementById('offline-queue-sync-btn');
        if (btn) btn.addEventListener('click', async () => {
            const say = (type, msg) => { try { if (window.toast && toast[type]) toast[type](msg); } catch (e) { /* abaikan */ } };
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                say('error', 'Belum ada koneksi internet. Absen Anda aman di HP dan akan terkirim otomatis begitu ada sinyal.');
                return;
            }
            const label = btn.textContent;
            btn.disabled = true;
            btn.textContent = 'Menyinkronkan...';
            try {
                const st = await offlineQueue.flushQueue({ noJitter: true });
                if (st === 'busy' || st === 'locked') {
                    // sedang dikirim oleh proses lain - tunggu sampai antrean kosong
                    const habis = await offlineQueue.waitDrained(25000);
                    if (habis) window.dispatchEvent(new CustomEvent('offline-queue-synced', { detail: { count: 1 } }));
                }
                const sisa = await offlineQueue.getPendingCount().catch(() => 0);
                if (sisa > 0) say('info', sisa + ' absen belum terkirim (sinyal lemah / server sibuk). Absen tetap aman di HP, coba lagi sebentar.');
            } finally {
                btn.disabled = false;
                btn.textContent = label;
            }
        });
    });
}

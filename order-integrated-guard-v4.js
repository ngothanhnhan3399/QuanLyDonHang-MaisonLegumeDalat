/**
 * MLD ORDER INTEGRATED GUARD (v4)
 * Gắn trực tiếp cơ chế chống ghi đè mất dữ liệu Sheet, tắt tự động lưu khi dữ liệu máy đang rỗng,
 * và giữ riêng ngày của Cleverfood vs Trâu vàng & Tâm vàng.
 */
(function () {
  const ORDER_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1GaVWFxEcIKdqaoy0NWVSbpNRxMH3uWmMtH5ACYUiJ40/edit?usp=sharing';
  const SNAPSHOT_KEY = 'MLD_SHEET_LAST_SNAPSHOT_V4';
  const SPLIT_META_KEY = 'MLD_SPLIT_SYSTEM_META_V4';

  function hasAnyQty(obj) {
    if (!obj) return false;
    try {
      const s = JSON.stringify(obj);
      return /:\s*[1-9]|"quantities"\s*:\s*\{[^}]*[1-9]/.test(s);
    } catch (e) {
      return false;
    }
  }

  function saveSnapshot(data) {
    try {
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
        savedAt: Date.now(),
        remote: data
      }));
    } catch (e) {}
  }

  function getSnapshot() {
    try {
      const raw = localStorage.getItem(SNAPSHOT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function loadSplitMeta() {
    try {
      const raw = localStorage.getItem(SPLIT_META_KEY);
      const p = raw ? JSON.parse(raw) : {};
      return {
        active: p.active || 'cle',
        cle: p.cle || { orderDate: '', pickupDate: '', deliveryDate: '', userEdited: false },
        direct: p.direct || { orderDate: '', pickupDate: '', deliveryDate: '', userEdited: false }
      };
    } catch (e) {
      return {
        active: 'cle',
        cle: { orderDate: '', pickupDate: '', deliveryDate: '', userEdited: false },
        direct: { orderDate: '', pickupDate: '', deliveryDate: '', userEdited: false }
      };
    }
  }

  let splitMeta = loadSplitMeta();
  function saveSplitMeta() {
    try {
      localStorage.setItem(SPLIT_META_KEY, JSON.stringify(splitMeta));
    } catch (e) {}
  }

  function detectSystem(text) {
    const t = String(text || '').toLowerCase();
    if (t.includes('cleverfood') || t.includes('lđt') || t.includes('mđ') || t.includes('htm') || t.includes('hqv')) {
      return 'cle';
    }
    if (t.includes('trâu') || t.includes('tâm') || t.includes('đặt hàng')) {
      return 'direct';
    }
    return splitMeta.active || 'cle';
  }

  function applyDatesForActiveSystem() {
    const cur = splitMeta[splitMeta.active] || {};
    const inputs = Array.from(document.querySelectorAll('input[type="date"], input[id*="date"], input[name*="date"]'));
    inputs.forEach((el) => {
      const h = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.dataset.role || '')).toLowerCase();
      if (h.includes('pickup') || h.includes('lay')) {
        if (cur.pickupDate && el.value !== cur.pickupDate) el.value = cur.pickupDate;
      } else if (h.includes('delivery') || h.includes('nhan')) {
        if (cur.deliveryDate && el.value !== cur.deliveryDate) el.value = cur.deliveryDate;
      } else {
        if (cur.orderDate && el.value !== cur.orderDate) el.value = cur.orderDate;
      }
    });
  }

  // Chặn tự động lưu / đẩy lên Sheet nếu dữ liệu local đang trống hoàn toàn so với snapshot Sheet
  function shouldBlockEmptyAutoPush(payload) {
    if (!payload) return false;
    const hasCle = hasAnyQty(payload.cleData || payload.cle);
    const hasDirect = hasAnyQty(payload.directData || payload.direct);
    if (hasCle || hasDirect) return false;

    const snap = getSnapshot();
    const sheetHasData = Boolean(
      snap && snap.remote && (
        (snap.remote.cle && Array.isArray(snap.remote.cle.items) && snap.remote.cle.items.length > 0) ||
        (snap.remote.direct && Array.isArray(snap.remote.direct.items) && snap.remote.direct.items.length > 0)
      )
    );
    return sheetHasData;
  }

  async function confirmPushIfNeeded(payload, isAutoSave) {
    if (shouldBlockEmptyAutoPush(payload)) {
      if (isAutoSave) {
        console.warn('[MLD Guard v4] Đã chặn tự động đẩy dữ liệu rỗng đè lên Sheet đang có đơn.');
        return false;
      }
      return window.confirm(
        'Dữ liệu trên máy đang trống (không có số lượng) trong khi Google Sheet đang có đơn. Bạn có chắc muốn ghi đè lên Sheet không?'
      );
    }

    const snap = getSnapshot();
    if (!isAutoSave && snap && snap.savedAt && window.__MLD_LAST_EDIT_AT__ && snap.savedAt > window.__MLD_LAST_EDIT_AT__) {
      return window.confirm(
        'Dữ liệu trên Sheet vừa có cập nhật mới hơn lần chỉnh sửa trên máy. Lưu từ máy lên có thể ghi đè Sheet. Bạn có chắc muốn tiếp tục?'
      );
    }
    return true;
  }

  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('button, [role="tab"], label') : null;
    if (!btn) return;
    const txt = btn.innerText || btn.textContent || '';
    if (/cleverfood|trâu vàng|tâm vàng/i.test(txt)) {
      splitMeta.active = detectSystem(txt);
      saveSplitMeta();
      setTimeout(applyDatesForActiveSystem, 30);
    }
  }, true);

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el || !el.matches) return;
    if (el.matches('input, select, textarea')) {
      window.__MLD_LAST_EDIT_AT__ = Date.now();
    }
    if (el.matches('input[type="date"]')) {
      const h = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.dataset.role || '')).toLowerCase();
      const sys = splitMeta.active || 'cle';
      splitMeta[sys].userEdited = true;
      if (h.includes('pickup') || h.includes('lay')) splitMeta[sys].pickupDate = el.value;
      else if (h.includes('delivery') || h.includes('nhan')) splitMeta[sys].deliveryDate = el.value;
      else splitMeta[sys].orderDate = el.value;
      saveSplitMeta();
    }
  }, true);

  document.addEventListener('input', (e) => {
    if (e.target && e.target.matches && e.target.matches('input, select, textarea')) {
      window.__MLD_LAST_EDIT_AT__ = Date.now();
    }
  }, true);

  if (typeof window.fetch === 'function' && !window.__MLD_FETCH_GUARD_V4__) {
    const origFetch = window.fetch.bind(window);
    window.fetch = async function (input, init = {}) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const method = ((init && init.method) || 'GET').toUpperCase();

      if (url.includes('/exec') && method === 'POST' && init && typeof init.body === 'string') {
        try {
          const parsed = JSON.parse(init.body);
          if (parsed && (parsed.action === 'syncOrders' || parsed.cleData || parsed.directData)) {
            parsed.sheetUrl = parsed.sheetUrl || ORDER_SHEET_URL;
            parsed.cleMeta = parsed.cleMeta || splitMeta.cle;
            parsed.directMeta = parsed.directMeta || splitMeta.direct;
            const isAuto = Boolean(parsed._autoSave);
            delete parsed._autoSave;

            const ok = await confirmPushIfNeeded(parsed, isAuto);
            if (!ok) {
              return new Response(JSON.stringify({ success: false, skipped: true, reason: 'Blocked empty/unsafe overwrite' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
              });
            }
            init = { ...init, body: JSON.stringify(parsed) };
          }
        } catch (err) {}
      }

      const resp = await origFetch(input, init);
      if (url.includes('/exec') && method === 'GET') {
        try {
          const data = await resp.clone().json();
          if (data && data.success) {
            saveSnapshot(data);
            if (data.cle && data.cle.dates && !splitMeta.cle.userEdited) {
              splitMeta.cle = { ...splitMeta.cle, ...data.cle.dates };
            }
            if (data.direct && data.direct.dates && !splitMeta.direct.userEdited) {
              splitMeta.direct = { ...splitMeta.direct, ...data.direct.dates };
            }
            saveSplitMeta();
            setTimeout(applyDatesForActiveSystem, 30);
          }
        } catch (e) {}
      }
      return resp;
    };
    window.__MLD_FETCH_GUARD_V4__ = true;
  }

  window.MLDIntegratedGuard = {
    ORDER_SHEET_URL,
    getSplitMeta: () => JSON.parse(JSON.stringify(splitMeta)),
    applyDatesForActiveSystem,
    getSnapshot
  };
})();

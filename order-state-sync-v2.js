/**
 * MLD ORDER STATE & SYNC GUARD (v2)
 * Tự động gắn vào Web App đặt hàng (Trâu vàng, Tâm vàng, Cleverfood: LĐT, MĐ, HTM, HQV)
 * - Tự động lưu nháp tức thì vào localStorage (chống mất đơn khi chuyển tab/reload/thoát app).
 * - Tách biệt rõ Đẩy lên Sheet (không tự kéo dữ liệu cũ về ghi đè) và Tải từ Sheet (có cảnh báo khi đang có đơn trên máy).
 * - Khóa ngày người dùng vừa chọn (userEditedDates = true) để ngày đặt hàng/lấy hàng/nhận hàng không bị ngày cũ trên Sheet ghi đè.
 */

(function () {
  const STORAGE_PREFIX = 'MLD_ORDER_DRAFT_V2_';
  const LATEST_KEY = STORAGE_PREFIX + 'LATEST';
  const DEFAULT_ORDER_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1GaVWFxEcIKdqaoy0NWVSbpNRxMH3uWmMtH5ACYUiJ40/edit?usp=sharing';

  const defaultOrderState = {
    customer: 'Cleverfood',
    branch: 'MĐ',
    meta: {
      orderDate: '',
      pickupDate: '',
      deliveryDate: '',
      userEditedDates: false
    },
    byDate: {},
    lastSyncedAt: null,
    syncStatus: 'idle'
  };

  let saveTimer = null;

  function getActiveDateKey(meta = orderState.meta) {
    const raw = (meta && (meta.orderDate || meta.deliveryDate || meta.pickupDate)) || '';
    return String(raw).trim() || 'default';
  }

  function loadOrderStateSafe() {
    try {
      const latestRaw = localStorage.getItem(LATEST_KEY);
      let best = latestRaw ? JSON.parse(latestRaw) : null;

      const keys = Object.keys(localStorage).filter(k => k.startsWith(STORAGE_PREFIX) && k !== LATEST_KEY);
      for (const k of keys) {
        const parsed = JSON.parse(localStorage.getItem(k) || 'null');
        if (parsed && typeof parsed === 'object') {
          if (!best || (parsed.updatedAt || 0) >= (best.updatedAt || 0)) {
            best = parsed;
          }
        }
      }

      if (!best || !best.state) {
        return JSON.parse(JSON.stringify(defaultOrderState));
      }

      return {
        ...JSON.parse(JSON.stringify(defaultOrderState)),
        ...best.state,
        meta: {
          ...defaultOrderState.meta,
          ...((best.state && best.state.meta) || {})
        }
      };
    } catch (err) {
      console.warn('[MLD Guard] Lỗi đọc localStorage, dùng bản nháp mặc định:', err);
      return JSON.parse(JSON.stringify(defaultOrderState));
    }
  }

  let orderState = loadOrderStateSafe();

  function persistOrderDraftNow(reason = 'auto') {
    try {
      const dateKey = getActiveDateKey(orderState.meta);
      const record = {
        updatedAt: Date.now(),
        reason,
        state: orderState
      };
      localStorage.setItem(STORAGE_PREFIX + dateKey, JSON.stringify(record));
      localStorage.setItem(LATEST_KEY, JSON.stringify(record));
      return true;
    } catch (err) {
      console.error('[MLD Guard] Không lưu được bản nháp:', err);
      return false;
    }
  }

  function scheduleAutoSaveDraft(reason = 'edit') {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persistOrderDraftNow(reason);
    }, 200);
  }

  window.addEventListener('beforeunload', () => persistOrderDraftNow('beforeunload'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      persistOrderDraftNow('hidden');
    }
  });

  function onUserChangeOrderDates({ orderDate, pickupDate, deliveryDate } = {}) {
    const prevKey = getActiveDateKey(orderState.meta);
    const prevData = orderState.byDate[prevKey];

    if (typeof orderDate === 'string') orderState.meta.orderDate = orderDate;
    if (typeof pickupDate === 'string') orderState.meta.pickupDate = pickupDate;
    if (typeof deliveryDate === 'string') orderState.meta.deliveryDate = deliveryDate;
    orderState.meta.userEditedDates = true;

    const nextKey = getActiveDateKey(orderState.meta);
    if (!orderState.byDate[nextKey]) {
      orderState.byDate[nextKey] = prevData
        ? {
            direct: JSON.parse(JSON.stringify(prevData.direct || {})),
            cle: JSON.parse(JSON.stringify(prevData.cle || {})),
            updatedAt: Date.now()
          }
        : { direct: {}, cle: {}, updatedAt: Date.now() };
    }

    persistOrderDraftNow('date_change');
    syncDateInputsToUI();
  }

  function clearOrKeepNewOrder(keepNewDate = true) {
    const dateKey = getActiveDateKey(orderState.meta);
    const currentBucket = orderState.byDate[dateKey] || { direct: {}, cle: {} };

    const zeroMap = (obj = {}) => {
      const next = {};
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          next[k] = zeroMap(v);
        } else {
          next[k] = 0;
        }
      }
      return next;
    };

    orderState.byDate[dateKey] = {
      direct: zeroMap(currentBucket.direct),
      cle: zeroMap(currentBucket.cle),
      updatedAt: Date.now()
    };

    if (keepNewDate) {
      orderState.meta.userEditedDates = true;
    }

    persistOrderDraftNow('clear_keep_new');
  }

  function updateItemQuantity(group, productKey, branchOrStore, qty) {
    const dateKey = getActiveDateKey(orderState.meta);
    if (!orderState.byDate[dateKey]) {
      orderState.byDate[dateKey] = { direct: {}, cle: {}, updatedAt: Date.now() };
    }
    const bucket = group === 'cle' ? orderState.byDate[dateKey].cle : orderState.byDate[dateKey].direct;
    if (!bucket[productKey] || typeof bucket[productKey] !== 'object') {
      bucket[productKey] = {};
    }

    const cleanQty = Math.max(0, Number(String(qty).replace(',', '.')) || 0);
    bucket[productKey][branchOrStore] = cleanQty;
    orderState.byDate[dateKey].updatedAt = Date.now();

    scheduleAutoSaveDraft('qty_change');
  }

  function buildDefaultSyncPayload(state) {
    const dateKey = getActiveDateKey(state.meta);
    const bucket = state.byDate[dateKey] || { direct: {}, cle: {} };
    return {
      action: 'syncOrders',
      sheetUrl: DEFAULT_ORDER_SHEET_URL,
      meta: {
        orderDate: state.meta.orderDate,
        pickupDate: state.meta.pickupDate,
        deliveryDate: state.meta.deliveryDate,
        orderDateVN: state.meta.orderDate,
        pickupDateVN: state.meta.pickupDate,
        deliveryDateVN: state.meta.deliveryDate
      },
      directData: bucket.direct,
      cleData: bucket.cle
    };
  }

  /**
   * ĐẨY LÊN SHEET: Chỉ gửi dữ liệu đang có trên máy, KHÔNG tự động kéo dữ liệu cũ về ghi đè.
   */
  async function pushOrderToSheet(endpointUrl, payloadBuilder) {
    persistOrderDraftNow('before_push');
    orderState.syncStatus = 'saving';

    const payload = typeof payloadBuilder === 'function'
      ? payloadBuilder(orderState)
      : buildDefaultSyncPayload(orderState);

    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok || data.success === false || data.status === 'error') {
      orderState.syncStatus = 'error';
      persistOrderDraftNow('after_push_error');
      throw new Error(data.error || data.message || 'Lỗi lưu lên Google Sheet');
    }

    orderState.lastSyncedAt = new Date().toISOString();
    orderState.syncStatus = 'saved';
    persistOrderDraftNow('after_push_success');
    return data;
  }

  /**
   * TẢI TỪ SHEET: Hỏi xác nhận khi đang có dữ liệu trên máy, và KHÔNG ghi đè ngày nếu người dùng đã tự chọn.
   */
  async function pullOrderFromSheet(endpointUrl, { forceOverwrite = false } = {}) {
    const dateKey = getActiveDateKey(orderState.meta);
    const hasLocalDraft = Boolean(
      orderState.byDate[dateKey] &&
      JSON.stringify(orderState.byDate[dateKey]).match(/[1-9]/)
    );

    if (hasLocalDraft && !forceOverwrite) {
      const ok = window.confirm(
        'Đang có dữ liệu đơn nhập trên máy. Tải từ Sheet có thể ghi đè số lượng hiện tại. Bạn có chắc muốn tải về?'
      );
      if (!ok) return null;
    }

    persistOrderDraftNow('before_pull');
    const urlWithSheet = endpointUrl.indexOf('sheetUrl=') === -1
      ? (endpointUrl + (endpointUrl.indexOf('?') === -1 ? '?' : '&') + 'sheetUrl=' + encodeURIComponent(DEFAULT_ORDER_SHEET_URL))
      : endpointUrl;

    const res = await fetch(urlWithSheet, { method: 'GET' });
    const remote = await res.json();
    if (!remote || remote.success === false) {
      throw new Error((remote && remote.error) || 'Không tải được dữ liệu từ Sheet');
    }

    if (!orderState.meta.userEditedDates && remote.dates) {
      if (remote.dates.orderDate) orderState.meta.orderDate = remote.dates.orderDate;
      if (remote.dates.pickupDate) orderState.meta.pickupDate = remote.dates.pickupDate;
      if (remote.dates.deliveryDate) orderState.meta.deliveryDate = remote.dates.deliveryDate;
    }

    const targetKey = getActiveDateKey(orderState.meta);
    orderState.byDate[targetKey] = {
      direct: remote.direct || orderState.byDate[targetKey]?.direct || {},
      cle: remote.cle || orderState.byDate[targetKey]?.cle || {},
      updatedAt: Date.now()
    };

    persistOrderDraftNow('after_pull');
    syncDateInputsToUI();
    return remote;
  }

  function findDateInputByHint(hints) {
    const inputs = Array.from(document.querySelectorAll('input[type="date"], input[data-role*="date"], input[id*="date"], input[name*="date"]'));
    for (const el of inputs) {
      const hay = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.dataset.role || '') + ' ' + (el.placeholder || '')).toLowerCase();
      if (hints.some(h => hay.includes(h))) return el;
    }
    return null;
  }

  function syncDateInputsToUI() {
    const elOrder = findDateInputByHint(['order', 'dat_hang', 'dathang']);
    const elPickup = findDateInputByHint(['pickup', 'lay_hang', 'layhang']);
    const elDelivery = findDateInputByHint(['delivery', 'nhan_hang', 'nhanhang']);

    if (elOrder && orderState.meta.orderDate && elOrder.value !== orderState.meta.orderDate) {
      elOrder.value = orderState.meta.orderDate;
    }
    if (elPickup && orderState.meta.pickupDate && elPickup.value !== orderState.meta.pickupDate) {
      elPickup.value = orderState.meta.pickupDate;
    }
    if (elDelivery && orderState.meta.deliveryDate && elDelivery.value !== orderState.meta.deliveryDate) {
      elDelivery.value = orderState.meta.deliveryDate;
    }
  }

  function attachDOMGuards() {
    // Theo dõi mọi thay đổi trên ô ngày và số lượng để lưu nháp ngay
    document.addEventListener('change', (e) => {
      const target = e.target;
      if (!target || !target.matches) return;
      if (target.matches('input[type="date"]')) {
        const hay = ((target.id || '') + ' ' + (target.name || '') + ' ' + (target.dataset.role || '')).toLowerCase();
        if (hay.includes('pickup') || hay.includes('lay')) {
          onUserChangeOrderDates({ pickupDate: target.value });
        } else if (hay.includes('delivery') || hay.includes('nhan')) {
          onUserChangeOrderDates({ deliveryDate: target.value });
        } else {
          onUserChangeOrderDates({ orderDate: target.value });
        }
      } else if (target.matches('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]')) {
        scheduleAutoSaveDraft('input_change');
      }
    }, true);

    document.addEventListener('input', (e) => {
      const target = e.target;
      if (target && target.matches && target.matches('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]')) {
        scheduleAutoSaveDraft('typing');
      }
    }, true);

    // Chặn các nút "Tải từ Sheet" / "Tải tất cả" nếu đang có dữ liệu chưa lưu/nhập trên máy để cảnh báo trước khi ghi đè
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('button, a, [role="button"]') : null;
      if (!btn) return;
      const txt = (btn.innerText || btn.textContent || '').trim().toLowerCase();
      if (txt.includes('tải từ sheet') || txt.includes('tải tất cả')) {
        const dateKey = getActiveDateKey(orderState.meta);
        const hasLocalDraft = Boolean(
          orderState.byDate[dateKey] &&
          JSON.stringify(orderState.byDate[dateKey]).match(/[1-9]/)
        );
        if (hasLocalDraft) {
          const ok = window.confirm(
            'Đang có dữ liệu đơn nhập trên máy. Tải từ Sheet có thể ghi đè số lượng hiện tại. Bạn có chắc muốn tải về?'
          );
          if (!ok) {
            e.preventDefault();
            e.stopPropagation();
          }
        }
      }
    }, true);

    syncDateInputsToUI();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachDOMGuards);
  } else {
    attachDOMGuards();
  }

  // Expose API toàn cục để gọi trực tiếp từ code cũ nếu cần
  window.MLDOrderGuard = {
    getState: () => orderState,
    persistNow: persistOrderDraftNow,
    onUserChangeOrderDates,
    clearOrKeepNewOrder,
    updateItemQuantity,
    pushOrderToSheet,
    pullOrderFromSheet,
    syncDateInputsToUI
  };
})();

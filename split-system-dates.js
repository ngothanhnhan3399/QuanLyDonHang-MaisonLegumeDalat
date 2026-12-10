/**
 * TÁCH RIÊNG NGÀY ĐẶT HÀNG / LẤY HÀNG / NHẬN HÀNG CHO TỪNG HỆ ĐƠN:
 * - 'cle': Cleverfood (VD: ngày 8)
 * - 'direct': Đơn đặt hàng Trâu vàng & Tâm vàng (VD: ngày 9)
 *
 * Cách dùng:
 * - Gắn thêm file này sau order-state-sync-v2.js (hoặc thay thế phần quản lý ngày/payload).
 * - Khi người dùng đổi ngày khi đang chọn Cleverfood -> chỉ cập nhật ngày của Cleverfood.
 * - Khi người dùng đổi ngày khi đang chọn Trâu vàng / Tâm vàng -> chỉ cập nhật ngày của Trâu vàng & Tâm vàng.
 * - Khi đẩy lên Sheet -> gửi đúng meta riêng của từng hệ (cleMeta cho Cleverfood, directMeta cho Trâu vàng & Tâm vàng).
 */

(function () {
  const SPLIT_META_KEY = 'MLD_SPLIT_SYSTEM_META_V1';
  const ORDER_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1GaVWFxEcIKdqaoy0NWVSbpNRxMH3uWmMtH5ACYUiJ40/edit?usp=sharing';

  function emptyDateSet() {
    return {
      orderDate: '',
      pickupDate: '',
      deliveryDate: '',
      userEdited: false,
      updatedAt: 0
    };
  }

  function loadSplitMeta() {
    try {
      const raw = localStorage.getItem(SPLIT_META_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        activeSystem: (parsed && parsed.activeSystem) || 'cle', // 'cle' | 'direct'
        cle: { ...emptyDateSet(), ...((parsed && parsed.cle) || {}) },
        direct: { ...emptyDateSet(), ...((parsed && parsed.direct) || {}) }
      };
    } catch (e) {
      return {
        activeSystem: 'cle',
        cle: emptyDateSet(),
        direct: emptyDateSet()
      };
    }
  }

  let splitMeta = loadSplitMeta();

  function saveSplitMeta() {
    try {
      localStorage.setItem(SPLIT_META_KEY, JSON.stringify(splitMeta));
    } catch (e) {
      console.error('[SplitMeta] Không lưu được ngày riêng:', e);
    }
  }

  function detectSystemFromLabelOrContext(labelOrHint) {
    const s = String(labelOrHint || '').toLowerCase();
    if (s.includes('cleverfood') || s.includes('cle') || s.includes('lđt') || s.includes('mđ') || s.includes('htm') || s.includes('hqv')) {
      return 'cle';
    }
    if (s.includes('trâu') || s.includes('tâm') || s.includes('direct') || s.includes('đơn đặt hàng')) {
      return 'direct';
    }
    return splitMeta.activeSystem || 'cle';
  }

  function setActiveSystem(systemOrLabel) {
    splitMeta.activeSystem = detectSystemFromLabelOrContext(systemOrLabel);
    saveSplitMeta();
    syncDateInputsForActiveSystem();
    return splitMeta.activeSystem;
  }

  function setSystemDates(systemKey, { orderDate, pickupDate, deliveryDate, userEdited = true } = {}) {
    const sys = systemKey === 'direct' ? 'direct' : 'cle';
    if (typeof orderDate === 'string') splitMeta[sys].orderDate = orderDate;
    if (typeof pickupDate === 'string') splitMeta[sys].pickupDate = pickupDate;
    if (typeof deliveryDate === 'string') splitMeta[sys].deliveryDate = deliveryDate;
    splitMeta[sys].userEdited = Boolean(userEdited);
    splitMeta[sys].updatedAt = Date.now();
    saveSplitMeta();
    syncDateInputsForActiveSystem();
  }

  function getSystemDates(systemKey) {
    const sys = systemKey === 'direct' ? 'direct' : 'cle';
    return { ...splitMeta[sys] };
  }

  function findDateInputs() {
    const inputs = Array.from(document.querySelectorAll('input[type="date"], input[data-role*="date"], input[id*="date"], input[name*="date"]'));
    let elOrder = null, elPickup = null, elDelivery = null;
    for (const el of inputs) {
      const hay = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.dataset.role || '') + ' ' + (el.placeholder || '')).toLowerCase();
      if (!elPickup && (hay.includes('pickup') || hay.includes('lay_hang') || hay.includes('layhang') || hay.includes('lấy'))) {
        elPickup = el;
      } else if (!elDelivery && (hay.includes('delivery') || hay.includes('nhan_hang') || hay.includes('nhanhang') || hay.includes('nhận'))) {
        elDelivery = el;
      } else if (!elOrder) {
        elOrder = el;
      }
    }
    return { elOrder, elPickup, elDelivery };
  }

  function syncDateInputsForActiveSystem() {
    const cur = splitMeta[splitMeta.activeSystem] || emptyDateSet();
    const { elOrder, elPickup, elDelivery } = findDateInputs();

    if (elOrder && cur.orderDate && elOrder.value !== cur.orderDate) {
      elOrder.value = cur.orderDate;
    }
    if (elPickup && cur.pickupDate && elPickup.value !== cur.pickupDate) {
      elPickup.value = cur.pickupDate;
    }
    if (elDelivery && cur.deliveryDate && elDelivery.value !== cur.deliveryDate) {
      elDelivery.value = cur.deliveryDate;
    }
  }

  /**
   * Tạo payload gửi lên Apps Script v5 với meta tách biệt cho từng hệ:
   * - cleMeta cho tab "Danh sách đặt hàng Cleverfood"
   * - directMeta cho tab "Danh sách đặt hàng" (Trâu vàng & Tâm vàng)
   */
  function buildSplitSyncPayload(basePayload = {}) {
    const cleD = splitMeta.cle;
    const dirD = splitMeta.direct;
    const activeD = splitMeta[splitMeta.activeSystem] || cleD;

    return {
      ...basePayload,
      action: basePayload.action || 'syncOrders',
      sheetUrl: basePayload.sheetUrl || ORDER_SHEET_URL,
      // Giữ tương thích ngược nếu script đọc meta chung
      meta: {
        orderDate: activeD.orderDate,
        pickupDate: activeD.pickupDate,
        deliveryDate: activeD.deliveryDate,
        orderDateVN: activeD.orderDate,
        pickupDateVN: activeD.pickupDate,
        deliveryDateVN: activeD.deliveryDate,
        cle: {
          orderDate: cleD.orderDate,
          pickupDate: cleD.pickupDate,
          deliveryDate: cleD.deliveryDate,
          orderDateVN: cleD.orderDate,
          pickupDateVN: cleD.pickupDate,
          deliveryDateVN: cleD.deliveryDate
        },
        direct: {
          orderDate: dirD.orderDate,
          pickupDate: dirD.pickupDate,
          deliveryDate: dirD.deliveryDate,
          orderDateVN: dirD.orderDate,
          pickupDateVN: dirD.pickupDate,
          deliveryDateVN: dirD.deliveryDate
        }
      },
      cleMeta: {
        orderDate: cleD.orderDate,
        pickupDate: cleD.pickupDate,
        deliveryDate: cleD.deliveryDate,
        orderDateVN: cleD.orderDate,
        pickupDateVN: cleD.pickupDate,
        deliveryDateVN: cleD.deliveryDate
      },
      directMeta: {
        orderDate: dirD.orderDate,
        pickupDate: dirD.pickupDate,
        deliveryDate: dirD.deliveryDate,
        orderDateVN: dirD.orderDate,
        pickupDateVN: dirD.pickupDate,
        deliveryDateVN: dirD.deliveryDate
      }
    };
  }

  /**
   * Áp dụng ngày trả về từ Sheet cho từng hệ, nhưng KHÔNG ghi đè nếu hệ đó đã được người dùng chỉnh tay
   */
  function applyRemoteDatesSafely(remote = {}) {
    if (remote.cle && remote.cle.dates && !splitMeta.cle.userEdited) {
      if (remote.cle.dates.orderDate) splitMeta.cle.orderDate = remote.cle.dates.orderDate;
      if (remote.cle.dates.pickupDate) splitMeta.cle.pickupDate = remote.cle.dates.pickupDate;
      if (remote.cle.dates.deliveryDate) splitMeta.cle.deliveryDate = remote.cle.dates.deliveryDate;
    }
    if (remote.direct && remote.direct.dates && !splitMeta.direct.userEdited) {
      if (remote.direct.dates.orderDate) splitMeta.direct.orderDate = remote.direct.dates.orderDate;
      if (remote.direct.dates.pickupDate) splitMeta.direct.pickupDate = remote.direct.dates.pickupDate;
      if (remote.direct.dates.deliveryDate) splitMeta.direct.deliveryDate = remote.direct.dates.deliveryDate;
    }
    saveSplitMeta();
    syncDateInputsForActiveSystem();
  }

  function attachSplitListeners() {
    // Bắt khi người dùng bấm chọn khách hàng / hệ đơn (Cleverfood vs Trâu vàng / Tâm vàng)
    document.addEventListener('click', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('button, [role="tab"], [data-customer], [data-system], label') : null;
      if (!el) return;
      const hint = [
        el.dataset.customer || '',
        el.dataset.system || '',
        el.id || '',
        el.innerText || el.textContent || ''
      ].join(' ');
      const lower = hint.toLowerCase();
      if (lower.includes('cleverfood') || lower.includes('trâu vàng') || lower.includes('tâm vàng')) {
        setActiveSystem(hint);
      }
    }, true);

    // Bắt khi người dùng thay đổi ô ngày -> chỉ ghi vào hệ đang chọn (cle hoặc direct)
    document.addEventListener('change', (e) => {
      const target = e.target;
      if (!target || !target.matches || !target.matches('input[type="date"]')) return;
      const hay = ((target.id || '') + ' ' + (target.name || '') + ' ' + (target.dataset.role || '')).toLowerCase();
      const sys = splitMeta.activeSystem || 'cle';
      if (hay.includes('pickup') || hay.includes('lay')) {
        setSystemDates(sys, { pickupDate: target.value, userEdited: true });
      } else if (hay.includes('delivery') || hay.includes('nhan')) {
        setSystemDates(sys, { deliveryDate: target.value, userEdited: true });
      } else {
        setSystemDates(sys, { orderDate: target.value, userEdited: true });
      }
    }, true);

    syncDateInputsForActiveSystem();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachSplitListeners);
  } else {
    attachSplitListeners();
  }

  window.MLDSplitDate = {
    getAll: () => JSON.parse(JSON.stringify(splitMeta)),
    setActiveSystem,
    setSystemDates,
    getSystemDates,
    buildSplitSyncPayload,
    applyRemoteDatesSafely,
    syncDateInputsForActiveSystem
  };
})();

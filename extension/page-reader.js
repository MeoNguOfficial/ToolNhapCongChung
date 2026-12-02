(function () {
  if (window.__UCHI_READER_HOOKED__) return;
  window.__UCHI_READER_HOOKED__ = true;

  function cleanSelectText(sel) {
    if (!sel || sel.selectedIndex < 0) return "";
    const opt = sel.options[sel.selectedIndex];
    if (!opt) return "";
    let txt = (opt.getAttribute("label") || opt.textContent || opt.value || "").trim();
    if (/^(?:string|number):/.test(txt)) return "";
    return txt;
  }

  function readVal(root, selector) {
    const el = (root || document).querySelector(selector);
    if (!el) return "";
    if (el.tagName === "SELECT") return cleanSelectText(el);
    return String(el.value || "").trim();
  }

  function findScope() {
    if (!window.angular) return null;
    const candidates = [
      document.getElementById("accordion"),
      document.querySelector('[ng-controller]'),
      document.querySelector('[ng-model="contract.contract_number"]')
    ].filter(Boolean);

    for (const el of candidates) {
      try {
        const s = window.angular.element(el).scope();
        if (s && (s.contract || s.privys || s.listProperty)) return s;
      } catch (e) {}
    }
    return null;
  }

  function lookupPersonNameById(list, idVal) {
    if (!Array.isArray(list) || idVal === undefined || idVal === null || idVal === "") return "";
    const hit = list.find(it => String(it.userId) === String(idVal) || String(it.id) === String(idVal));
    if (!hit) return "";
    return [hit.family_name || "", hit.first_name || ""].filter(Boolean).join(" ").trim();
  }

  function extractFromScope(scope) {
    const c = scope.contract || {};
    const drafterSel = document.querySelector('select[ng-model="contract.drafter_id"]');
    const notarySel = document.querySelector('select[ng-model="contract.notary_id"]');

    const drafterName =
      lookupPersonNameById(scope.drafters, c.drafter_id) ||
      cleanSelectText(drafterSel);
    const notaryName =
      lookupPersonNameById(scope.notarys, c.notary_id) ||
      cleanSelectText(notarySel);

    const privysRaw = (scope.privys && Array.isArray(scope.privys.privy)) ? scope.privys.privy : [];
    const privys = privysRaw.map(group => ({
      persons: (Array.isArray(group.persons) ? group.persons : []).map(p => ({
        template: p.template,
        name: p.name || "",
        passport: p.passport || "",
        address: p.address || "",
        org_name: p.org_name || "",
        org_code: p.org_code || "",
        org_address: p.org_address || ""
      }))
    }));

    const propsRaw = (scope.listProperty && Array.isArray(scope.listProperty.properties)) ? scope.listProperty.properties : [];
    const properties = propsRaw.map(prop => ({
      type: prop.type || "",
      property_info: prop.property_info || "",
      land_certificate: (prop.land && prop.land.land_certificate) || "",
      car_license_number: (prop.vehicle && prop.vehicle.car_license_number) || "",
      car_regist_number: (prop.vehicle && prop.vehicle.car_regist_number) || ""
    }));

    return {
      contract_number: c.contract_number || readVal(document, '[ng-model="contract.contract_number"]'),
      received_date: c.received_date || readVal(document, '[ng-model="contract.received_date"]'),
      notary_date: c.notary_date || readVal(document, '[ng-model="contract.notary_date"]'),
      kind_name: (scope.contractKind && scope.contractKind.name) || readVal(document, '[ng-model="contractKind.name"]'),
      template_name: (scope.contractTemplate && scope.contractTemplate.name) || readVal(document, '[ng-model="contractTemplate.name"]'),
      summary: c.summary || readVal(document, '[ng-model="contract.summary"]'),
      drafter_name: drafterName,
      notary_name: notaryName,
      privys,
      properties,
      bank_name: (scope.bank && scope.bank.name) || readVal(document, '[ng-model="bank.name"]'),
      crediter_name: c.crediter_name || readVal(document, '[ng-model="contract.crediter_name"]'),
      cost_tt91: c.cost_tt91 !== undefined ? c.cost_tt91 : readVal(document, '[ng-model="contract.cost_tt91"]'),
      cost_draft: c.cost_draft !== undefined ? c.cost_draft : readVal(document, '[ng-model="contract.cost_draft"]'),
      cost_notary_outsite: c.cost_notary_outsite !== undefined ? c.cost_notary_outsite : readVal(document, '[ng-model="contract.cost_notary_outsite"]'),
      cost_other_determine: c.cost_other_determine !== undefined ? c.cost_other_determine : readVal(document, '[ng-model="contract.cost_other_determine"]'),
      note: c.note || readVal(document, '[ng-model="contract.note"]')
    };
  }

  function extractFromDom() {
    const privys = [];
    document.querySelectorAll('[ng-repeat*="privys.privy"]').forEach(groupEl => {
      const persons = [];
      groupEl.querySelectorAll('[ng-repeat*="item.persons"]').forEach(pEl => {
        const orgName = readVal(pEl, '[ng-model="item1.org_name"]');
        const orgCode = readVal(pEl, '[ng-model="item1.org_code"]');
        const orgAddr = readVal(pEl, '[ng-model="item1.org_address"]');
        const name = readVal(pEl, '[ng-model="item1.name"]');
        const passport = readVal(pEl, '[ng-model="item1.passport"]');
        const address = readVal(pEl, '[ng-model="item1.address"]');
        if (orgName || orgCode || orgAddr || name || passport || address) {
          persons.push({
            template: (orgName || orgCode || orgAddr) ? 2 : 1,
            org_name: orgName,
            org_code: orgCode,
            org_address: orgAddr,
            name,
            passport,
            address
          });
        }
      });
      if (persons.length) privys.push({ persons });
    });

    const properties = [];
    document.querySelectorAll('[ng-repeat*="listProperty.properties"]').forEach(propEl => {
      const type = readVal(propEl, 'select[ng-model="item.type"]') ||
        (propEl.querySelector('select[ng-model="item.type"]') ? propEl.querySelector('select[ng-model="item.type"]').value : "");
      const cleanType = String(type).replace(/^(?:string|number):/, "");
      const property_info = readVal(propEl, '[ng-model="item.property_info"]');
      const land_certificate = readVal(propEl, '[ng-model="item.land.land_certificate"]');
      const car_license_number = readVal(propEl, '[ng-model="item.vehicle.car_license_number"]');
      const car_regist_number = readVal(propEl, '[ng-model="item.vehicle.car_regist_number"]');
      if (property_info || land_certificate || car_license_number || car_regist_number) {
        properties.push({
          type: cleanType,
          property_info,
          land_certificate,
          car_license_number,
          car_regist_number
        });
      }
    });

    return {
      contract_number: readVal(document, '[ng-model="contract.contract_number"]'),
      received_date: readVal(document, '[ng-model="contract.received_date"]'),
      notary_date: readVal(document, '[ng-model="contract.notary_date"]'),
      kind_name: readVal(document, '[ng-model="contractKind.name"]'),
      template_name: readVal(document, '[ng-model="contractTemplate.name"]'),
      summary: readVal(document, '[ng-model="contract.summary"]'),
      drafter_name: readVal(document, 'select[ng-model="contract.drafter_id"]'),
      notary_name: readVal(document, 'select[ng-model="contract.notary_id"]'),
      privys,
      properties,
      bank_name: readVal(document, '[ng-model="bank.name"]'),
      crediter_name: readVal(document, '[ng-model="contract.crediter_name"]'),
      cost_tt91: readVal(document, '[ng-model="contract.cost_tt91"]'),
      cost_draft: readVal(document, '[ng-model="contract.cost_draft"]'),
      cost_notary_outsite: readVal(document, '[ng-model="contract.cost_notary_outsite"]'),
      cost_other_determine: readVal(document, '[ng-model="contract.cost_other_determine"]'),
      note: readVal(document, '[ng-model="contract.note"]')
    };
  }

  function extractUchiData() {
    const scope = findScope();
    const data = scope ? extractFromScope(scope) : extractFromDom();
    // If scope had empty privys/properties due to binding timing, supplement from DOM
    if (scope && (!data.privys || !data.privys.length)) {
      const domData = extractFromDom();
      if (domData.privys.length) data.privys = domData.privys;
      if (!data.properties.length && domData.properties.length) data.properties = domData.properties;
    }
    return data;
  }

  let lastSignature = "";
  let debounceTimer = null;

  function emitIfReady(force) {
    const isDetailPage = /\/uchi\/contract\//i.test(location.pathname) || Boolean(document.querySelector('[ng-model="contract.contract_number"]'));
    if (!isDetailPage) return;

    const data = extractUchiData();
    const hasCore = Boolean(data.contract_number || data.template_name || (data.privys && data.privys.length));
    if (!hasCore) return;

    const sig = location.href + "::" + JSON.stringify(data);
    if (!force && sig === lastSignature) return;
    lastSignature = sig;

    window.postMessage({
      type: "UCHI_READER_DATA",
      manual: Boolean(force),
      sourceUrl: location.href,
      data
    }, "*");
  }

  function scheduleCheck() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => emitIfReady(false), 650);
  }

  // Listen to manual trigger from content script / popup
  window.addEventListener("message", ev => {
    if (ev.source !== window || !ev.data) return;
    if (ev.data.type === "UCHI_READER_MANUAL_TRIGGER") {
      emitIfReady(true);
    }
  });

  // Watch SPA route changes ("khi sang trang auto đọc")
  const origPush = history.pushState;
  history.pushState = function () {
    const ret = origPush.apply(this, arguments);
    lastSignature = "";
    scheduleCheck();
    return ret;
  };
  const origReplace = history.replaceState;
  history.replaceState = function () {
    const ret = origReplace.apply(this, arguments);
    lastSignature = "";
    scheduleCheck();
    return ret;
  };
  window.addEventListener("popstate", () => { lastSignature = ""; scheduleCheck(); });
  window.addEventListener("hashchange", () => { lastSignature = ""; scheduleCheck(); });

  // Watch AngularJS async data population
  const observer = new MutationObserver(scheduleCheck);
  observer.observe(document.body, { childList: true, subtree: true });

  // Initial check after load
  setTimeout(() => emitIfReady(false), 800);
  setTimeout(() => emitIfReady(false), 2200);
})();

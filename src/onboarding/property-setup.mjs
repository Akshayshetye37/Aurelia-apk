const COUNTRY_CURRENCY = Object.freeze({
  AD:"EUR", AE:"AED", AF:"AFN", AG:"XCD", AI:"XCD", AL:"ALL", AM:"AMD", AO:"AOA", AQ:"USD", AR:"ARS", AS:"USD", AT:"EUR", AU:"AUD", AW:"AWG", AX:"EUR", AZ:"AZN",
  BA:"BAM", BB:"BBD", BD:"BDT", BE:"EUR", BF:"XOF", BG:"EUR", BH:"BHD", BI:"BIF", BJ:"XOF", BL:"EUR", BM:"BMD", BN:"BND", BO:"BOB", BQ:"USD", BR:"BRL", BS:"BSD", BT:"BTN", BV:"NOK", BW:"BWP", BY:"BYN", BZ:"BZD",
  CA:"CAD", CC:"AUD", CD:"CDF", CF:"XAF", CG:"XAF", CH:"CHF", CI:"XOF", CK:"NZD", CL:"CLP", CM:"XAF", CN:"CNY", CO:"COP", CR:"CRC", CU:"CUP", CV:"CVE", CW:"ANG", CX:"AUD", CY:"EUR", CZ:"CZK",
  DE:"EUR", DJ:"DJF", DK:"DKK", DM:"XCD", DO:"DOP", DZ:"DZD",
  EC:"USD", EE:"EUR", EG:"EGP", EH:"MAD", ER:"ERN", ES:"EUR", ET:"ETB",
  FI:"EUR", FJ:"FJD", FK:"FKP", FM:"USD", FO:"DKK", FR:"EUR",
  GA:"XAF", GB:"GBP", GD:"XCD", GE:"GEL", GF:"EUR", GG:"GBP", GH:"GHS", GI:"GIP", GL:"DKK", GM:"GMD", GN:"GNF", GP:"EUR", GQ:"XAF", GR:"EUR", GS:"GBP", GT:"GTQ", GU:"USD", GW:"XOF", GY:"GYD",
  HK:"HKD", HM:"AUD", HN:"HNL", HR:"EUR", HT:"HTG", HU:"HUF",
  ID:"IDR", IE:"EUR", IL:"ILS", IM:"GBP", IN:"INR", IO:"USD", IQ:"IQD", IR:"IRR", IS:"ISK", IT:"EUR",
  JE:"GBP", JM:"JMD", JO:"JOD", JP:"JPY",
  KE:"KES", KG:"KGS", KH:"KHR", KI:"AUD", KM:"KMF", KN:"XCD", KP:"KPW", KR:"KRW", KW:"KWD", KY:"KYD", KZ:"KZT",
  LA:"LAK", LB:"LBP", LC:"XCD", LI:"CHF", LK:"LKR", LR:"LRD", LS:"LSL", LT:"EUR", LU:"EUR", LV:"EUR", LY:"LYD",
  MA:"MAD", MC:"EUR", MD:"MDL", ME:"EUR", MF:"EUR", MG:"MGA", MH:"USD", MK:"MKD", ML:"XOF", MM:"MMK", MN:"MNT", MO:"MOP", MP:"USD", MQ:"EUR", MR:"MRU", MS:"XCD", MT:"EUR", MU:"MUR", MV:"MVR", MW:"MWK", MX:"MXN", MY:"MYR", MZ:"MZN",
  NA:"NAD", NC:"XPF", NE:"XOF", NF:"AUD", NG:"NGN", NI:"NIO", NL:"EUR", NO:"NOK", NP:"NPR", NR:"AUD", NU:"NZD", NZ:"NZD",
  OM:"OMR",
  PA:"PAB", PE:"PEN", PF:"XPF", PG:"PGK", PH:"PHP", PK:"PKR", PL:"PLN", PM:"EUR", PN:"NZD", PR:"USD", PS:"ILS", PT:"EUR", PW:"USD", PY:"PYG",
  QA:"QAR",
  RE:"EUR", RO:"RON", RS:"RSD", RU:"RUB", RW:"RWF",
  SA:"SAR", SB:"SBD", SC:"SCR", SD:"SDG", SE:"SEK", SG:"SGD", SH:"SHP", SI:"EUR", SJ:"NOK", SK:"EUR", SL:"SLE", SM:"EUR", SN:"XOF", SO:"SOS", SR:"SRD", SS:"SSP", ST:"STN", SV:"USD", SX:"ANG", SY:"SYP", SZ:"SZL",
  TC:"USD", TD:"XAF", TF:"EUR", TG:"XOF", TH:"THB", TJ:"TJS", TK:"NZD", TL:"USD", TM:"TMT", TN:"TND", TO:"TOP", TR:"TRY", TT:"TTD", TV:"AUD", TW:"TWD", TZ:"TZS",
  UA:"UAH", UG:"UGX", UM:"USD", US:"USD", UY:"UYU", UZ:"UZS",
  VA:"EUR", VC:"XCD", VE:"VES", VG:"USD", VI:"USD", VN:"VND", VU:"VUV",
  WF:"XPF", WS:"WST",
  YE:"YER", YT:"EUR",
  ZA:"ZAR", ZM:"ZMW", ZW:"ZWG"
});

const REQUIRED_FIELDS = Object.freeze([
  "propertyName", "propertyType", "ownerName", "phone",
  "address", "city", "state", "postalCode", "countryCode"
]);

export function currencyForCountry(countryCode) {
  const code = String(countryCode || "").trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(COUNTRY_CURRENCY, code) ? COUNTRY_CURRENCY[code] : null;
}

function supportsPmsBillingCurrency(currencyCode) {
  const code = String(currencyCode || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: code })
      .resolvedOptions().maximumFractionDigits === 2;
  } catch (_) { return false; }
}

export function currencySymbolForCountry(countryCode) {
  const currency = currencyForCountry(countryCode);
  if (!currency) return "";
  const locale = "en-" + String(countryCode).toUpperCase();
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
      .formatToParts(0).find(part => part.type === "currency")?.value || currency;
  } catch (_) {
    try {
      return new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "narrowSymbol" })
        .formatToParts(0).find(part => part.type === "currency")?.value || currency;
    } catch (_) { return currency; }
  }
}

export function getCountryOptions(locale = "en") {
  let names;
  try { names = new Intl.DisplayNames([locale], { type: "region" }); }
  catch (_) { names = null; }
  return Object.keys(COUNTRY_CURRENCY).filter(code => supportsPmsBillingCurrency(COUNTRY_CURRENCY[code])).sort().map(code => ({
    code,
    name: names ? names.of(code) : code,
    currencyCode: COUNTRY_CURRENCY[code]
  })).sort((a, b) => a.name.localeCompare(b.name, locale));
}

export function validatePropertyProfile(profile = {}) {
  const errors = [];
  for (const field of REQUIRED_FIELDS) {
    if (!String(profile[field] ?? "").trim()) errors.push(field);
  }
  const phone = String(profile.phone || "").replace(/[^0-9]/g, "");
  if (String(profile.phone || "").trim() && (phone.length < 7 || phone.length > 15) && !errors.includes("phone")) errors.push("phone");
  const email = String(profile.email || "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("email");
  const country = String(profile.countryCode || "").trim().toUpperCase();
  const currency = currencyForCountry(country);
  if (country && (!currency || !supportsPmsBillingCurrency(currency)) && !errors.includes("countryCode")) errors.push("countryCode");
  return errors;
}

export function hasPropertyOperationalHistory(state = {}) {
  if (!state || typeof state !== "object" || Array.isArray(state)) return false;
  const recordCollections = [
    "rooms", "guests", "bookings", "cancelled", "financialLedger", "tables",
    "sales", "inventory", "stockLedger", "expenses", "upiSessions", "audit"
  ];
  if (recordCollections.some(key => Array.isArray(state[key]) && state[key].length > 0)) return true;
  const menu = state.menu;
  return !!menu && typeof menu === "object" && !Array.isArray(menu) && Object.keys(menu).length > 0;
}

export function createFreshWorkspaceState(defaultState) {
  if (!defaultState || typeof defaultState !== "object") throw new TypeError("A default PMS state is required.");
  const state = JSON.parse(JSON.stringify(defaultState));
  for (const key of [
    "rooms", "guests", "bookings", "cancelled", "financialLedger", "tables",
    "sales", "inventory", "stockLedger", "expenses", "upiSessions", "audit"
  ]) state[key] = [];
  state.menu = {};
  state.todayRevenue = 0;
  state.histRevenue = [0, 0, 0, 0, 0, 0, 0];
  state.nextId = 1;
  state.invoiceSeq = 1;
  state.settings = {
    ...state.settings,
    name: "",
    ownerName: "",
    propertyType: "",
    phone: "",
    email: "",
    addr: "",
    addressLine: "",
    city: "",
    state: "",
    postalCode: "",
    countryCode: "",
    currencyCode: "INR",
    currencySymbol: "₹",
    cur: "₹",
    tax: "",
    gst: 0,
    upi: "",
    logoDataUrl: "",
    propertyProfileComplete: false
  };
  state.restaurant = {
    ...state.restaurant,
    name: "Aurelia Dinning",
    phone: "",
    addr: "",
    tax: "",
    gst: 0,
    cur: "₹",
    enabled: false
  };
  state.deviceBackup = {
    folder: false,
    folderLabel: "",
    destination: "local",
    verified: false,
    driveFull: false,
    textOnlyMode: false,
    last: null,
    file: ""
  };
  state.onboarding = {
    completed: false,
    step: "property",
    tourStep: 0,
    draft: {
      propertyName: "",
      propertyType: "",
      ownerName: "",
      phone: "",
      email: "",
      address: "",
      city: "",
      state: "",
      postalCode: "",
      countryCode: "IN",
      logoDataUrl: "",
      diningEnabled: false,
      diningName: "Aurelia Dinning",
      diningPhone: "",
      diningAddress: ""
    }
  };
  return state;
}

export const PROPERTY_REQUIRED_FIELDS = REQUIRED_FIELDS;
export const COUNTRY_CURRENCY_MAP = COUNTRY_CURRENCY;

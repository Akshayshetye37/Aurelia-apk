const LANGUAGES = Object.freeze(["en", "mr", "hi"]);
const TYPES = Object.freeze(["booking_confirmed", "payment_due", "checkout_completed"]);

function clean(value, fallback = "") {
  const normalized = String(value == null ? "" : value).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return normalized || fallback;
}

export function normalizeGuestMessagePhone(value, defaultCallingCode = "91") {
  let digits = String(value == null ? "" : value).replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) {
    const callingCode = String(defaultCallingCode || "").replace(/\D/g, "");
    if (!/^[1-9][0-9]{0,2}$/.test(callingCode)) return "";
    digits = callingCode + digits;
  }
  return /^[1-9][0-9]{9,14}$/.test(digits) ? digits : "";
}

export function createWhatsAppMessageUrl(phone, body, defaultCallingCode = "91") {
  const digits = normalizeGuestMessagePhone(phone, defaultCallingCode);
  const text = String(body == null ? "" : body).trim();
  if (!digits) throw new Error("A valid guest phone number is required.");
  if (!text || text.length > 4096) throw new Error("The WhatsApp message is empty or too long.");
  return "https://wa.me/" + digits + "?text=" + encodeURIComponent(text);
}

export function createSmsComposerUri(phone, body, defaultCallingCode = "91") {
  const digits = normalizeGuestMessagePhone(phone, defaultCallingCode);
  const text = String(body == null ? "" : body).trim();
  if (!digits) throw new Error("A valid guest phone number is required.");
  if (!text || text.length > 1600) throw new Error("The SMS draft is empty or exceeds 1,600 characters.");
  return "smsto:" + digits + "?body=" + encodeURIComponent(text);
}

export function createGuestMessageDraft(input = {}) {
  const type = String(input.type || "");
  const language = String(input.language || "en").toLowerCase();
  if (!TYPES.includes(type)) throw new Error("Unsupported guest message type.");
  if (!LANGUAGES.includes(language)) throw new Error("Unsupported guest message language.");

  const guestName = clean(input.guestName, "Guest");
  const propertyName = clean(input.propertyName, "Aurelia PMS");
  const rooms = clean(input.rooms, clean(input.room, "—"));
  const arrival = clean(input.arrivalLabel, "—");
  const departure = clean(input.departureLabel, "—");
  const checkInTime = clean(input.checkInTime, "14:00");
  const checkOutTime = clean(input.checkOutTime, "11:00");
  const balance = clean(input.balanceText);
  const total = clean(input.totalText);
  const advance = clean(input.advanceText);
  const due = clean(input.dueText, balance);

  const copy = {
    en: {
      booking_confirmed: "Hello " + guestName + ", your booking at " + propertyName + " is confirmed.\nRooms: " + rooms + "\nStay: " + arrival + " to " + departure + "\nBooking total: " + (total || "To be confirmed") + "\nAdvance received: " + (advance || "₹0.00") + "\nBalance due: " + (due || "To be confirmed") + "\nCheck-in: " + checkInTime + " · Check-out: " + checkOutTime + "\nWe look forward to welcoming you.",
      payment_due: "Hello " + guestName + ", this is a reminder from " + propertyName + " about the outstanding balance of " + balance + " for room(s) " + rooms + ". Please contact us if you have already paid. We record payment only after receipt is verified.",
      checkout_completed: "Hello " + guestName + ", thank you for staying at " + propertyName + ". Check-out for room(s) " + rooms + " is complete. We hope to welcome you again. Have a safe journey."
    },
    mr: {
      booking_confirmed: "नमस्कार " + guestName + ", " + propertyName + " येथील आपले बुकिंग निश्चित झाले आहे.\nखोल्या: " + rooms + "\nमुक्काम: " + arrival + " ते " + departure + "\nबुकिंगची एकूण रक्कम: " + (total || "कळविण्यात येईल") + "\nमिळालेली आगाऊ रक्कम: " + (advance || "₹0.00") + "\nबाकी रक्कम: " + (due || "कळविण्यात येईल") + "\nचेक-इन: " + checkInTime + " · चेक-आउट: " + checkOutTime + "\nआपले स्वागत करण्यास आम्ही उत्सुक आहोत.",
      payment_due: "नमस्कार " + guestName + ", " + propertyName + " कडून खोली " + rooms + " साठी " + balance + " बाकी असल्याची आठवण करून देत आहोत. आपण आधीच पैसे भरले असल्यास कृपया आम्हाला कळवा. रक्कम मिळाल्याची खात्री केल्यानंतरच पेमेंट नोंदवले जाते.",
      checkout_completed: "नमस्कार " + guestName + ", " + propertyName + " येथे राहिल्याबद्दल धन्यवाद. खोली " + rooms + " साठी चेक-आउट पूर्ण झाले आहे. पुन्हा आपले स्वागत करण्याची आम्हाला संधी मिळो. आपला प्रवास सुखकर होवो."
    },
    hi: {
      booking_confirmed: "नमस्कार " + guestName + ", " + propertyName + " में आपकी बुकिंग पक्की हो गई है।\nकमरे: " + rooms + "\nठहरने की अवधि: " + arrival + " से " + departure + "\nबुकिंग की कुल राशि: " + (total || "पुष्टि की जाएगी") + "\nप्राप्त अग्रिम राशि: " + (advance || "₹0.00") + "\nबाकी राशि: " + (due || "पुष्टि की जाएगी") + "\nचेक-इन: " + checkInTime + " · चेक-आउट: " + checkOutTime + "\nआपका स्वागत करने के लिए उत्सुक हैं।",
      payment_due: "नमस्कार " + guestName + ", " + propertyName + " की ओर से कमरा " + rooms + " के लिए " + balance + " शेष होने की याद दिला रहे हैं। यदि आपने पहले ही भुगतान कर दिया है, तो कृपया हमें बताएं। भुगतान की पुष्टि मिलने के बाद ही उसे दर्ज किया जाता है।",
      checkout_completed: "नमस्कार " + guestName + ", " + propertyName + " में ठहरने के लिए धन्यवाद। कमरा " + rooms + " का चेक-आउट पूरा हो गया है। हमें आशा है कि आप फिर आएंगे। आपकी यात्रा मंगलमय हो।"
    }
  };

  if (type === "payment_due" && !balance) throw new Error("A current outstanding balance is required for a payment reminder.");
  return {
    type,
    language,
    text: copy[language][type]
  };
}

export const GUEST_MESSAGE_LANGUAGES = LANGUAGES;
export const GUEST_MESSAGE_TYPES = TYPES;

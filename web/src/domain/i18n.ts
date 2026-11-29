/**
 * Factual booking messages, generated from validated fields only (never from model free text).
 * IDs, docks and times are inserted verbatim so every language states the same facts.
 */
export type Lang = "en" | "hi" | "hinglish";

type Vars = Record<string, string | number | undefined>;
const T: Record<string, Record<Lang, string>> = {
  language_menu: {
    en: "Welcome to SetuHaul. Reply 1 for English, 2 for हिंदी, 3 for Hinglish.",
    hi: "SetuHaul में आपका स्वागत है। English के लिए 1, हिंदी के लिए 2, Hinglish के लिए 3 भेजें।",
    hinglish: "SetuHaul mein swagat hai. English ke liye 1, Hindi ke liye 2, Hinglish ke liye 3 bhejiye.",
  },
  request_pending: {
    en: "Requested: Dock {dock}, {start}-{end} for {order}. Pending warehouse approval (ref {request}). Your current booking stays valid until then.",
    hi: "अनुरोध भेजा गया: डॉक {dock}, {start}-{end} ({order})। वेयरहाउस की मंज़ूरी बाकी है (रेफ़ {request})। तब तक आपकी मौजूदा बुकिंग मान्य रहेगी।",
    hinglish:
      "Request bhej di: Dock {dock}, {start}-{end} ({order}). Warehouse approval pending hai (ref {request}). Tab tak aapki purani booking valid hai.",
  },
  approved: {
    en: "Confirmed: Dock {dock}, {start}-{end} for {order}. Booking {appointment}.",
    hi: "पुष्टि हुई: डॉक {dock}, {start}-{end} ({order})। बुकिंग {appointment}।",
    hinglish: "Confirm ho gaya: Dock {dock}, {start}-{end} ({order}). Booking {appointment}.",
  },
  rejected: {
    en: "Your request for Dock {dock} {start} was not approved: {reason}. Your existing booking is unchanged. Reply to see other options.",
    hi: "डॉक {dock} {start} का अनुरोध मंज़ूर नहीं हुआ: {reason}। आपकी मौजूदा बुकिंग वैसी ही है। दूसरे विकल्प देखने के लिए जवाब दें।",
    hinglish:
      "Dock {dock} {start} ki request approve nahi hui: {reason}. Aapki purani booking same hai. Dusre options ke liye reply karein.",
  },
  conflict: {
    en: "Dock {dock} {start} is no longer available ({reason}), so it could not be confirmed. Your existing booking is unchanged. Reply to see current options.",
    hi: "डॉक {dock} {start} अब उपलब्ध नहीं है ({reason}), इसलिए पुष्टि नहीं हो सकी। आपकी मौजूदा बुकिंग वैसी ही है। नए विकल्पों के लिए जवाब दें।",
    hinglish:
      "Dock {dock} {start} ab available nahi hai ({reason}), isliye confirm nahi hua. Purani booking same hai. Naye options ke liye reply karein.",
  },
  expired: {
    en: "Your request for Dock {dock} {start} expired before approval. Your existing booking is unchanged. Reply to check again.",
    hi: "डॉक {dock} {start} का अनुरोध मंज़ूरी से पहले समाप्त हो गया। आपकी मौजूदा बुकिंग वैसी ही है। दोबारा देखने के लिए जवाब दें।",
    hinglish:
      "Dock {dock} {start} ki request approval se pehle expire ho gayi. Purani booking same hai. Dobara check karne ke liye reply karein.",
  },
  proposal: {
    en: "The warehouse suggests Dock {dock}, {start}-{end} for {order} instead. Reply YES to accept or NO to decline (valid until {until}).",
    hi: "वेयरहाउस इसके बजाय डॉक {dock}, {start}-{end} ({order}) सुझा रहा है। मंज़ूर करने के लिए YES, मना करने के लिए NO भेजें ({until} तक मान्य)।",
    hinglish:
      "Warehouse iske badle Dock {dock}, {start}-{end} ({order}) suggest kar raha hai. Accept ke liye YES, mana karne ke liye NO bhejiye ({until} tak valid).",
  },
  cancelled: {
    en: "Your booking {appointment} for {order} has been cancelled.",
    hi: "{order} के लिए आपकी बुकिंग {appointment} रद्द कर दी गई है।",
    hinglish: "{order} ki booking {appointment} cancel ho gayi hai.",
  },
  escalated: {
    en: "I couldn't find a safe automatic option, so I've passed this to the operations team with all your details (case {case}). A coordinator will contact you. You don't need to repeat anything.",
    hi: "मुझे कोई सुरक्षित स्वचालित विकल्प नहीं मिला, इसलिए आपकी पूरी जानकारी ऑपरेशंस टीम को भेज दी है (केस {case})। कोऑर्डिनेटर आपसे संपर्क करेंगे। कुछ दोहराने की ज़रूरत नहीं है।",
    hinglish:
      "Koi safe automatic option nahi mila, isliye poori details operations team ko bhej di hain (case {case}). Coordinator aapse contact karenge. Kuch repeat karne ki zaroorat nahi.",
  },
  unknown_sender: {
    en: "This number isn't registered with SetuHaul. Please ask your carrier or dispatcher to enroll it. No shipment details can be shared until then.",
    hi: "यह नंबर SetuHaul में पंजीकृत नहीं है। कृपया अपने कैरियर या डिस्पैचर से इसे जुड़वाएँ। तब तक कोई शिपमेंट जानकारी साझा नहीं की जा सकती।",
    hinglish:
      "Yeh number SetuHaul mein registered nahi hai. Apne carrier ya dispatcher se enroll karwaiye. Tab tak shipment details share nahi ho sakti.",
  },
  human_joined: {
    en: "A SetuHaul coordinator has joined this chat.",
    hi: "SetuHaul के एक कोऑर्डिनेटर इस चैट में जुड़ गए हैं।",
    hinglish: "SetuHaul ke ek coordinator is chat mein jud gaye hain.",
  },
  automation_resumed: {
    en: "You're back with the SetuHaul assistant. How can I help?",
    hi: "आप फिर से SetuHaul सहायक से बात कर रहे हैं। मैं कैसे मदद करूँ?",
    hinglish: "Aap wapas SetuHaul assistant ke saath hain. Kaise help karun?",
  },
};

export function t(key: keyof typeof T, lang: Lang | null | undefined, vars: Vars = {}): string {
  const tpl = T[key][lang ?? "en"] ?? T[key].en;
  return tpl.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}

export function normalizeLang(v: string | null | undefined): Lang | null {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  if (["1", "en", "english", "eng"].includes(s)) return "en";
  if (["2", "hi", "hindi", "हिंदी", "हिन्दी"].includes(s)) return "hi";
  if (["3", "hinglish"].includes(s)) return "hinglish";
  return null;
}

/** Cheap script detection used when no explicit preference exists. */
export function detectLang(text: string): Lang {
  if (/[ऀ-ॿ]/.test(text)) return "hi";
  if (/\b(hai|nahi|kya|mein|bhai|der|ghanta|pahunch|kal|abhi|chahiye|karo|kar do|wala|jaldi)\b/i.test(text))
    return "hinglish";
  return "en";
}

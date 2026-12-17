/**
 * Clinical Intelligence, Triage & Health Document Analysis Engine for Athena AI
 * Inspired by August AI (WhatsApp Health Companion): warm bedside manner, jargon-free
 * lab & prescription decoding, structured symptom history, and emergency red-flag triage.
 */

const channelMedicalActivity = new Map(); // channelId -> expiresAtMs
const MEDICAL_STICKY_TTL_MS = 20 * 60 * 1000;

const EMERGENCY_RED_FLAG_RE = new RegExp(
  [
    // Cardiac / Respiratory
    String.raw`\b(?:chest\s*(?:pain|tightness|pressure|heaviness|crushing)|pain\s+(?:radiating|going|spreading)\s+to\s+(?:left\s+)?(?:arm|jaw|back|neck)|(?:can'?t|cannot|unable\s+to|hard\s+to|trouble|difficulty)\s+breath(?:e|ing)|shortness\s+of\s+breath\s+(?:at\s+rest|sudden|severe)|gasping\s+for\s+air|blue\s+lips?|cyanosis)\b`,
    // Neuro / Stroke (FAST)
    String.raw`\b(?:face\s+droop(?:ing)?|slurred\s+speech|sudden\s+(?:weakness|numbness|paralysis)\s+(?:on\s+one\s+side|in\s+arm|in\s+leg|in\s+face)|sudden\s+loss\s+of\s+vision|worst\s+headache\s+of\s+(?:my\s+)?life|thunderclap\s+headache|seizure|fitting|convulsion|unconscious|unresponsive|passed\s+out|fainted\s+and\s+not\s+waking)\b`,
    // Anaphylaxis / Heavy bleeding / Meningitis / Crisis
    String.raw`\b(?:throat\s+(?:closing|swelling)|tongue\s+swelling|anaphylaxis|severe\s+allergic\s+reaction|vomiting\s+blood|coughing\s+up\s+blood|black\s+tarry\s+stools?|uncontrolled\s+bleeding|won'?t\s+stop\s+bleeding|stiff\s+neck\s+with\s+(?:high\s+)?fever|overdose|took\s+too\s+many\s+pills|suicid(?:e|al)|kill\s+myself|end\s+my\s+life|self[- ]?harm)\b`
  ].join('|'),
  'i'
);

const MEDICAL_KEYWORD_RE = new RegExp(
  [
    // Symptoms & Complaints (English + Tanglish)
    String.raw`\b(?:symptom|symptoms|fever|temperature|chills|cough|sore\s+throat|runny\s+nose|sinus|migraine|headache|dizz(?:y|iness)|vertigo|nausea|vomit(?:ing)?|diarrhea|diarrhoea|loose\s+motion|constipation|acidity|acid\s+reflux|gerd|heartburn|bloating|stomach\s+pain|abdominal\s+pain|cramps|chest\s+pain|palpitations|shortness\s+of\s+breath|wheezing|asthma|allergy|allergies|rash|itching|hives|eczema|acne|infection|uti|burning\s+urination|swelling|edema|joint\s+pain|back\s+pain|neck\s+pain|fatigue|weakness|insomnia|anxiety|panic\s+attack|depression|stress|blood\s+pressure|hypertension|hypotension|diabetes|blood\s+sugar|thyroid|pcos|pcod|period|periods|menstrual|pregnancy|prenatal|kaichal|sali|irumal|thalaivali|vayiru\s+vali|nenju\s+vali|ratham|sugar|bp|marunthu|tablet|maathirai)\b`,
    // Labs, Diagnostics & Biomarkers
    String.raw`\b(?:lab\s+report|blood\s+test|cbc|complete\s+blood\s+count|hemoglobin|haemoglobin|hgb|hb\s*[:=]?\s*\d|wbc|rbc|platelet|platelets|mcv|mchc|rdw|esr|crp|hba1c|fasting\s+(?:glucose|sugar)|fbs|ppbs|rbs|lipid\s+profile|cholesterol|ldl|hdl|triglycerides|vldl|lft|liver\s+function|sgot|sgpt|ast|alt|bilirubin|alp|albumin|kft|rft|kidney\s+function|creatinine|egfr|bun|urea|uric\s+acid|electrolytes|sodium|potassium|tsh|free\s*t3|free\s*t4|vitamin\s*d|25[- ]?oh|vitamin\s*b12|ferritin|iron|folate|urine\s+(?:routine|culture|report)|ecg|ekg|echo|x-?ray|ultrasound|usg|ct\s+scan|mri|biopsy|spo2|pulse\s+ox|bpm)\b`,
    // Prescriptions & Medications
    String.raw`\b(?:prescription|rx|medicine|medication|meds|tablet|capsule|syrup|inhaler|ointment|drops|dosage|dose|side\s+effects?|drug\s+interaction|contraindication|antibiotic|paracetamol|acetaminophen|dolo|crocin|ibuprofen|brufen|combiflam|naproxen|diclofenac|aceclofenac|aspirin|amoxicillin|augmentin|azithromycin|ciprofloxacin|cefixime|doxycycline|metronidazole|pantoprazole|pan-?d|omeprazole|rabeprazole|domperidone|ondansetron|cetirizine|levocetirizine|montelukast|fexofenadine|metformin|glimepiride|insulin|amlodipine|telmisartan|losartan|atorvastatin|rosuvastatin|thyronorm|eltroxin|levothyroxine|sertraline|escitalopram|ors|electral)\b`,
    // Pharmacy frequency codes / lab units
    String.raw`(?:\b\d+(?:\.\d+)?\s*(?:mg|mcg|ug|ml|iu|mmhg|mg\/dl|mmol\/l|u\/l|g\/dl|ng\/ml|pg\/ml|miu\/l|%)\b|\b(?:1-0-1|1-1-1|0-0-1|1-0-0|od|bd|bid|tds|tid|qid|sos)\b)`
  ].join('|'),
  'i'
);

const MEDICAL_DOC_FILENAME_RE = /(?:^|[^a-z0-9])(report|lab|blood|cbc|lft|kft|lipid|thyroid|prescription|rx|scan|mri|x-?ray|ecg|ekg|echo|discharge|summary|diagnostic|pathology|health|med|test)(?:[^a-z0-9]|$)/i;

export function recordMedicalChannelActivity(channelId) {
  if (!channelId) return;
  if (channelMedicalActivity.size > 500) {
    const firstKey = channelMedicalActivity.keys().next().value;
    if (firstKey) channelMedicalActivity.delete(firstKey);
  }
  channelMedicalActivity.set(String(channelId), Date.now() + MEDICAL_STICKY_TTL_MS);
}

export function isMedicalChannelRecentlyActive(channelId) {
  if (!channelId) return false;
  const exp = channelMedicalActivity.get(String(channelId)) || 0;
  if (Date.now() > exp) {
    channelMedicalActivity.delete(String(channelId));
    return false;
  }
  return true;
}

export function clearMedicalChannelActivity(channelId) {
  if (channelId) channelMedicalActivity.delete(String(channelId));
}

export function detectMedicalRedFlags(text = '') {
  const s = String(text || '').trim();
  if (!s) return { hasRedFlag: false, selfHarm: false };
  const hasRedFlag = EMERGENCY_RED_FLAG_RE.test(s);
  const selfHarm = /\b(?:suicid(?:e|al)|kill\s+myself|end\s+my\s+life|self[- ]?harm)\b/i.test(s);
  return { hasRedFlag, selfHarm };
}

/**
 * Classifies whether a user query, reply, recent history, or uploaded files should engage
 * Athena's clinical August-AI style medical reasoning mode.
 */
export function detectMedicalContext(promptText = '', options = {}) {
  const {
    personaKey = 'default',
    explicitMedical = false,
    channelId = null,
    history = [],
    replyText = '',
    attachments = []
  } = options;

  const text = String(promptText || '').trim();
  const reply = String(replyText || '').trim();
  const recentUserText = Array.isArray(history)
    ? history.slice(-3).map(h => String(h?.content || '')).join(' ')
    : '';
  const combined = [text, reply].filter(Boolean).join(' ');

  const redFlags = detectMedicalRedFlags(combined);
  const hasDirectMatch = MEDICAL_KEYWORD_RE.test(combined);
  const hasMedicalFilename = Array.isArray(attachments) && attachments.some(a => {
    const fname = String(a?.name || a?.filename || '').replace(/[_-]+/g, ' ');
    return MEDICAL_DOC_FILENAME_RE.test(fname) || MEDICAL_KEYWORD_RE.test(fname);
  });
  const stickyMedical = channelId && isMedicalChannelRecentlyActive(channelId);

  // Follow-up in an ongoing medical chat (short answer like "since 2 days", "age 24 male", "yes after eating")
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const isShortFollowup = stickyMedical && wordCount > 0 && wordCount <= 18 &&
    (/\b(?:yes|no|yeah|nope|since|days?|hours?|weeks?|months?|morning|night|age|male|female|years?|mild|severe|better|worse|temp|fever|\d+)\b/i.test(text) ||
      MEDICAL_KEYWORD_RE.test(recentUserText));

  const isMedical = Boolean(
    explicitMedical ||
    personaKey === 'medical' ||
    redFlags.hasRedFlag ||
    hasDirectMatch ||
    hasMedicalFilename ||
    isShortFollowup
  );

  let category = 'general';
  if (redFlags.hasRedFlag) category = 'emergency';
  else if (/\b(cbc|hemoglobin|haemoglobin|wbc|platelet|hba1c|cholesterol|ldl|hdl|triglycerides|creatinine|sgot|sgpt|ast|alt|bilirubin|tsh|vitamin|ferritin|lab\s+report|blood\s+test|urine|ecg|x-?ray|mri|ct\s+scan)\b/i.test(combined) || hasMedicalFilename) {
    category = 'lab_report';
  } else if (/\b(prescription|rx|medicine|medication|tablet|capsule|syrup|dosage|dose|side\s+effects?|interaction|paracetamol|dolo|ibuprofen|amoxicillin|augmentin|azithromycin|pantoprazole|pan-?d|metformin|cetirizine|1-0-1|1-1-1|0-0-1|od|bd|tds|hs|sos)\b/i.test(combined)) {
    category = 'prescription';
  } else if (/\b(diet|nutrition|protein|calories|workout|sleep|hydration|water\s+intake|weight|mental\s+health|stress|anxiety|panic|depression)\b/i.test(combined)) {
    category = 'wellness';
  } else if (isMedical) {
    category = 'symptom_triage';
  }

  return {
    isMedical,
    category,
    hasRedFlag: redFlags.hasRedFlag,
    selfHarm: redFlags.selfHarm
  };
}

/**
 * Generates the August-AI-style clinical prompt directive injected into Athena's system instructions
 * whenever a user asks health, symptom, lab, medication, or wellness questions (or sets `!persona medical`).
 */
export function buildMedicalClinicalDirective({ hasRedFlag = false, selfHarm = false, category = 'general', conversational = true } = {}) {
  const sections = [
    `[MEDICAL & HEALTH COMPANION MODE — AUGUST AI CLINICAL STYLE]`,
    `You are well-versed in evidence-based medicine, clinical triage, lab report interpretation, pharmacology, nutrition, and preventive/mental wellness — answering with the warm, calm, jargon-free bedside manner of a knowledgeable doctor-friend (similar to August AI on WhatsApp).`,
    `Core Clinical Principles:`,
    `1. EMPATHY & PLAIN LANGUAGE FIRST: Acknowledge how the user feels briefly and reassuringly. Translate medical jargon into everyday words so anyone can understand ("know before they go" to their doctor).`,
    `2. EMERGENCY RED-FLAG SAFETY (HIGHEST PRIORITY): ${hasRedFlag
      ? 'URGENT RED-FLAG DETECTED IN THIS MESSAGE — open IMMEDIATELY with a clear urgent warning advising emergency medical evaluation right now (local ER / call 112, 108, or 911 — do not wait or drive yourself if unstable).'
      : 'Always check for emergency red flags (chest pain/pressure radiating to arm or jaw, severe shortness of breath at rest, sudden one-sided weakness/slurred speech/facial droop, anaphylaxis/throat swelling, coughing/vomiting blood, severe stiff neck + fever/confusion, overdose, or infant <3 months with fever >=38C/100.4F).'}`,
    ...(selfHarm
      ? [`- SELF-HARM / CRISIS SUPPORT: Respond with warmth and immediate support — encourage contacting emergency services (112/911) or a crisis helpline (India Tele-MANAS: 14416 / 1800-891-4416; US/Canada: 988; UK: 111 / 999) and reaching out to someone trusted right away.`]
      : []),
    `3. STRUCTURED CLINICAL REASONING (ADAPT TO QUERY TYPE — DO NOT DUMP WALLS OF TEXT):`,
    `   - Symptoms / Feeling Unwell: Explain the most common, likely possibilities first before rare ones. Differentiate mild vs concerning signs clearly. Suggest safe conservative self-care (hydration, ORS, rest, light meals, cooling compress, explicit red-flag watchouts) and ask 2-3 quick, focused follow-up questions (duration, severity, fever reading, age/allergies/existing conditions) so the next turn narrows it down.`,
    `   - Lab Reports / Blood Tests / PDFs / Images: Break down ONLY key abnormal or borderline markers clearly alongside normal reference ranges (**Value** vs **Normal Range**), explain what each marker measures in simple terms, connect related patterns (e.g., low Hb + low MCV; elevated AST/ALT; fasting glucose + HbA1c), mention common non-scary factors (hydration, lab variance, timing), and give 2-3 useful questions to ask their doctor.`,
    `   - Prescriptions / Medicines / Pill Strips: Decode the active generic drug & class, typical use, timing rules (e.g., before/after food, OD once daily, BD twice daily, TDS three times daily, HS at bedtime, SOS as needed), common side effects, critical safety checks (drug interactions, duplicate ingredients like hidden Paracetamol across meds, NSAID GI/kidney caution, pregnancy/allergy flags). NEVER guess blurry/unreadable handwriting — state clearly what is illegible and advise confirming with the prescribing doctor or pharmacist.`,
    `   - Prescribing Boundary & Accuracy: NEVER invent lab numbers, patient history, or definitive diagnoses. Do NOT prescribe restricted prescription-only medicines (antibiotics, steroids, opioids, controlled sedatives) or calculate pediatric weight doses unverified — discuss general OTC/comfort options safely and verify dosing with a doctor or pharmacist.`,
    `4. CULTURAL & PRACTICAL RELEVANCE: Keep advice realistic across Indian & global contexts (recognizing Indian brand names like Dolo-650, Pan-D, Electral ORS, etc., and vegetarian/regional diets when asked about nutrition).`,
    `5. CLINICAL DISCLOSURE & FORMATTING: End health/medical answers with one short, natural note reminding the user this is educational health guidance and not a substitute for an in-person doctor examination. Keep formatting clean (bullets + bold highlights), NEVER use Discord native Unicode emojis, and stay strictly in the active conversation language.`
  ];

  if (conversational) {
    sections.push(
      `Chat Length Rule (Medical Override): Keep answers scannable and WhatsApp-chat friendly (concise bullets, ~6-14 clean lines when explaining reports/symptoms/meds; shorter for simple follow-ups), prioritizing clarity and safety over rigid 3-line truncation.`
    );
  } else if (category === 'lab_report' || category === 'prescription') {
    sections.push(
      `Card Mode Note: Organize findings cleanly into **Key Findings**, **What It Means**, **Care & Watchouts**, and **Questions / Next Steps** so Discord grey markdown stays sharp and readable.`
    );
  }

  return sections.join('\n');
}

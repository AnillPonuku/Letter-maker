/* IECE Letter Studio — built-in letterhead, letter types and defaults */
(function (LS) {
  'use strict';
  const A = window.LS_ASSETS || {};
  const A4 = { w: 595.28, h: 841.89 };
  LS.A4 = A4;

  /* The approved IECE letterhead. Signature and stamp are separate layers so each can be switched on/off.
     All positions are in PDF points (1/72 inch) from the top-left corner of an A4 page. */
  LS.BUILTIN_TEMPLATE = {
    id: 'iece',
    name: 'IECE Letterhead',
    builtin: true,
    pageW: A4.w,
    pageH: A4.h,
    bg: A.letterhead,
    bgMime: 'image/jpeg',
    thumb: A.thumb,
    // printable content frame (margins from each page edge, in pt)
    // top 61.6 mm puts the first line exactly where it sits in the Radhika Chilaka sample
    margins: { top: LS.mm2pt(61.6), bottom: LS.mm2pt(47), left: LS.mm2pt(19), right: LS.mm2pt(19) },
    signGap: 10, // space kept between the last line of text and the stamp/signature
    // only there when the private file js/signature-stamp.js is on this computer
    overlays: [
      Object.assign({ id: 'stamp', label: 'Company stamp', src: A.stamp }, (A.overlayPos || {}).stamp),
      Object.assign({ id: 'signature', label: 'MD signature', src: A.signature }, (A.overlayPos || {}).signature),
    ].filter((o) => o.src),
    zones: [
      { label: 'Logo & header artwork', x: 0, y: 0, w: A4.w, h: 148, layer: 'header' },
      { label: 'Footer & contact details', x: 0, y: 716, w: A4.w, h: A4.h - 716, layer: 'footer' },
      { label: 'Footer corner artwork', x: 0, y: 676, w: 44, h: A4.h - 676, layer: 'footer' },
    ],
    // The letterhead is printed in three layers that can each be switched on or off per page:
    // header artwork above `header`, footer artwork below `footer`, and the very light centre watermark between them.
    bands: { header: 155, footer: 655 },
  };

  /* Where the header / footer artwork of any letterhead sits (uploaded designs: worked out from the text area) */
  LS.templateBands = (t) => t.bands || {
    header: Math.max(10, t.margins.top - LS.mm2pt(3)),
    footer: Math.min(t.pageH - 10, t.pageH - t.margins.bottom + LS.mm2pt(3)),
  };

  /* Page design: what is printed on each page. 'all' = every page, 'first' = first page only,
     'rest' = every page except the first, 'none' = not printed; the footer can also be 'last' = last page only,
     'firstlast' = first and last pages. */
  LS.DEFAULT_PAGE = {
    header: 'all', footer: 'all', wm: 'all',
    wmLook: 'faint',      // faint = the letterhead's own very light watermark, clear = stronger IECE logo (like the activity manual)
    logo: false,          // small IECE logo at the top of page 1 when the header is not printed there
    numbers: 'none',      // none | bc (bottom centre) | br (bottom right)
    numFormat: 'n',       // n | page | pageof | dash
    numSkipFirst: false,
    topPlain: 25,         // mm — top margin on pages printed without the header
    bottomPlain: 22,      // mm — bottom margin on pages printed without the footer
  };
  LS.NUM_FORMATS = { n: '1', page: 'Page 1', pageof: 'Page 1 of 5', dash: '– 1 –' };
  LS.numberText = (fmt, n, total) => (fmt === 'page' ? `Page ${n}` : fmt === 'pageof' ? `Page ${n} of ${total}` : fmt === 'dash' ? `– ${n} –` : String(n));
  // the clear watermark and the small cover logo (pt, A4)
  LS.WATERMARK_BOX = { w: 440, h: 440 * 982 / 1224 };
  LS.COVER_LOGO_BOX = { w: 95, h: 95 * 285 / 360, y: 73 };

  /* The two approved choices shown on step 1 (only the clean one when the signature file is not on this computer) */
  LS.HAS_SIGNATURE = LS.BUILTIN_TEMPLATE.overlays.length > 0;
  LS.BUILTIN_VARIANTS = [
    { key: 'iece-signed', templateId: 'iece', name: 'IECE — Signature & Stamp', sub: 'Managing Director signature and company stamp are printed on the last page.', overlays: { stamp: true, signature: true } },
    { key: 'iece-plain', templateId: 'iece', name: 'IECE — No Signature & Stamp', sub: 'Clean letterhead. Sign and stamp by hand after printing.', overlays: { stamp: false, signature: false } },
  ].filter((v) => LS.HAS_SIGNATURE || v.key === 'iece-plain');

  /* Field library: reused by the letter types */
  const F = {
    urn: { label: 'Reference No. (URN)', type: 'urn', required: true, help: 'Suggested from your register. You can change it.' },
    date: { label: 'Letter date', type: 'date', required: true, default: 'today' },
    salutation: { label: 'Title', type: 'select', options: ['Ms.', 'Mr.', 'Mrs.', 'Dr.', 'Prof.', ''], default: 'Ms.', half: true },
    name: { label: 'Full name', type: 'text', required: true, placeholder: 'e.g. Radhika Chilaka', recipient: true, half: true, wide: true },
    role_full: { label: 'Role (full title)', type: 'text', required: true, placeholder: 'e.g. Communication & Soft Skills Trainer' },
    employee_code: { label: 'Employee code', type: 'text', required: true, placeholder: 'e.g. IECETR24/09', half: true },
    designation: { label: 'Designation', type: 'text', required: true, placeholder: 'e.g. CSS Trainer', half: true },
    from_date: { label: 'From date', type: 'date', required: true, half: true },
    to_date: { label: 'To date', type: 'date', required: true, half: true },
    institution: { label: 'College / institution', type: 'text', required: true, placeholder: 'e.g. JNTU Kakinada' },
    course: { label: 'Course', type: 'text', required: true, placeholder: 'e.g. B.Tech (ECE), 3rd year', half: true },
    domain: { label: 'Internship area', type: 'text', required: true, placeholder: 'e.g. Corporate Training & Content Development', half: true },
    project: { label: 'Work / project done', type: 'text', required: false, placeholder: 'e.g. designing soft-skills training material' },
    program: { label: 'Programme name', type: 'text', required: true, placeholder: 'e.g. Communication Skills & Personality Development' },
    hours: { label: 'Duration (hours)', type: 'text', required: false, placeholder: 'e.g. 40', half: true },
    batch: { label: 'Batch / organisation', type: 'text', required: false, placeholder: 'e.g. Batch 12, ABC College', half: true },
    address: { label: 'Address', type: 'textarea', required: false, placeholder: 'House no., street\nCity – PIN' },
    joining_date: { label: 'Date of joining', type: 'date', required: true, half: true },
    accept_by: { label: 'Accept offer by', type: 'date', required: true, half: true },
    location: { label: 'Work location', type: 'text', required: true, placeholder: 'e.g. Kakinada', half: true },
    salary: { label: 'Compensation', type: 'text', required: true, placeholder: 'e.g. Rs. 3,00,000 per annum (CTC)', half: true },
    recipient: { label: 'Recipient', type: 'text', required: true, placeholder: 'e.g. The Principal', recipient: true },
    recipient_address: { label: 'Recipient address', type: 'textarea', required: false, placeholder: 'Organisation\nStreet, City – PIN' },
    subject: { label: 'Subject', type: 'text', required: true, placeholder: 'e.g. Request for permission to conduct a workshop' },
  };
  LS.FIELD_LIB = F;

  /* Spacing follows the Radhika Chilaka sample: real blank lines between parts (like pressing Enter in Word)
     and no automatic paragraph gap (style.paraSpacing 0), so every letter lines up with the sample exactly. */
  const BL = '<p><br></p>';
  const BL2 = BL + BL;
  const LINES = { paraSpacing: 0 };
  const URN_DATE = `<p style="text-align:center"><b>Unique Reference Number (URN): {{urn}}</b></p>
${BL}
<p style="text-align:right"><b>Date: {{date}}</b></p>`;
  const CLOSING = `${BL2}
<p>With kind regards,<br>Team IECE</p>`;

  LS.LETTER_TYPES = [
    {
      id: 'relieving', name: 'Relieving-cum-Experience Letter', short: 'Experience_Letter', icon: 'badge',
      desc: 'Exact wording and spacing from your Radhika Chilaka sample.', badge: 'Your sample',
      fields: ['urn', 'date', 'salutation', 'name', 'role_full', 'employee_code', 'designation', 'from_date', 'to_date'],
      style: LINES,
      html: `${URN_DATE}
<p>TO<br>Dear <b>{{salutation}} {{name}}</b></p>
${BL2}
<p style="text-align:center"><b>Sub: Relieving-Cum-Experience Letter.</b></p>
${BL2}
<p>As per the natural expiry of your contract / agreement with us, we relieve you from your duty as a <b>‘{{role_full}}’</b>.</p>
${BL}
<p>We sincerely appreciate your contributions to the organization during your tenure and acknowledge your professional commitment and efforts.</p>
${BL2}${BL}
<p><b>Employee Code:</b> {{employee_code}}</p>
${BL}
<p><b>Duration (Academic Year):</b> (From {{from_date}} to {{to_date}})</p>
${BL}
<p><b>Designation:</b> {{designation}}</p>
${BL2}
<p>We wish you all the best in your future endeavors.</p>
${CLOSING}`,
    },
    {
      id: 'experience', name: 'Experience Certificate', short: 'Experience_Certificate', icon: 'award',
      desc: '“To whomsoever it may concern” certificate of service.', badge: 'Starter wording',
      fields: ['urn', 'date', 'salutation', 'name', 'employee_code', 'designation', 'from_date', 'to_date'],
      style: LINES,
      html: `${URN_DATE}
${BL2}
<p style="text-align:center"><b><u>EXPERIENCE CERTIFICATE</u></b></p>
${BL}
<p style="text-align:center"><b>TO WHOMSOEVER IT MAY CONCERN</b></p>
${BL2}
<p>This is to certify that <b>{{salutation}} {{name}}</b> (Employee Code: <b>{{employee_code}}</b>) worked with IECE as <b>{{designation}}</b> from <b>{{from_date}}</b> to <b>{{to_date}}</b>.</p>
${BL}
<p>During this period, we found {{salutation}} {{name}} to be sincere, hardworking and committed to the responsibilities entrusted. The conduct throughout the tenure was good.</p>
${BL2}
<p>We wish {{salutation}} {{name}} every success in all future endeavors.</p>
${CLOSING}`,
    },
    {
      id: 'internship', name: 'Internship Completion Certificate', short: 'Internship_Certificate', icon: 'school',
      desc: 'For students who completed an internship with IECE.', badge: 'Starter wording',
      fields: ['urn', 'date', 'salutation', 'name', 'course', 'institution', 'domain', 'project', 'from_date', 'to_date'],
      style: LINES,
      html: `${URN_DATE}
${BL2}
<p style="text-align:center"><b><u>INTERNSHIP COMPLETION CERTIFICATE</u></b></p>
${BL2}
<p>This is to certify that <b>{{salutation}} {{name}}</b>, a student of <b>{{course}}</b> at <b>{{institution}}</b>, has successfully completed an internship with IECE in the area of <b>{{domain}}</b> from <b>{{from_date}}</b> to <b>{{to_date}}</b>.</p>
${BL}
<p>During the internship, the intern worked on {{project}} and showed a positive attitude towards learning, punctuality and teamwork.</p>
${BL2}
<p>We wish {{salutation}} {{name}} all the best for a bright future.</p>
${CLOSING}`,
    },
    {
      id: 'training', name: 'Training Completion Letter', short: 'Training_Certificate', icon: 'mic',
      desc: 'For participants of an IECE training programme.', badge: 'Starter wording',
      fields: ['urn', 'date', 'salutation', 'name', 'batch', 'program', 'hours', 'from_date', 'to_date'],
      style: LINES,
      html: `${URN_DATE}
${BL2}
<p style="text-align:center"><b><u>TRAINING COMPLETION CERTIFICATE</u></b></p>
${BL2}
<p>This is to certify that <b>{{salutation}} {{name}}</b> ({{batch}}) has successfully completed the <b>{{program}}</b> training programme conducted by IECE from <b>{{from_date}}</b> to <b>{{to_date}}</b>, comprising <b>{{hours}} hours</b> of training.</p>
${BL}
<p>The participant attended the sessions with sincerity and actively took part in all activities.</p>
${BL2}
<p>We wish {{salutation}} {{name}} continued success.</p>
${CLOSING}`,
    },
    {
      id: 'offer', name: 'Offer Letter', short: 'Offer_Letter', icon: 'handshake',
      desc: 'Offer of employment with joining date and pay.', badge: 'Starter wording',
      fields: ['urn', 'date', 'salutation', 'name', 'address', 'designation', 'joining_date', 'location', 'salary', 'accept_by'],
      style: LINES,
      html: `${URN_DATE}
<p>TO<br><b>{{salutation}} {{name}}</b><br>{{address}}</p>
${BL2}
<p style="text-align:center"><b>Sub: Offer of Employment – {{designation}}</b></p>
${BL2}
<p>Dear {{salutation}} {{name}},</p>
${BL}
<p>We are pleased to offer you the position of <b>{{designation}}</b> at IECE. Your expected date of joining is <b>{{joining_date}}</b>, and you will be based at <b>{{location}}</b>.</p>
${BL}
<p>Your total compensation will be <b>{{salary}}</b>. The detailed terms and conditions of your employment will be shared with you at the time of joining.</p>
${BL}
<p>Please confirm your acceptance of this offer by signing and returning a copy of this letter on or before <b>{{accept_by}}</b>.</p>
${BL2}
<p>We look forward to welcoming you to the IECE team.</p>
${CLOSING}`,
    },
    {
      id: 'general', name: 'General Letter', short: 'Letter', icon: 'mail',
      desc: 'Reference number, date, recipient and subject — you write the body.', badge: 'Layout only',
      fields: ['urn', 'date', 'recipient', 'recipient_address', 'subject'],
      style: LINES,
      html: `${URN_DATE}
<p>TO<br><b>{{recipient}}</b><br>{{recipient_address}}</p>
${BL2}
<p style="text-align:center"><b>Sub: {{subject}}</b></p>
${BL2}
<p>Dear Sir/Madam,</p>
${BL}
<p>Type your letter here…</p>
${CLOSING}`,
    },
    {
      id: 'blank', name: 'Blank Letterhead', short: 'Document', icon: 'page',
      desc: 'Start from an empty page and type or paste anything.', badge: '',
      fields: [],
      html: `<p><br></p>`,
    },
  ];

  /* Documents: multi-page material such as activity lists and trainer copies.
     Defaults follow the "5th year – 1st Term Activities List" manual: Times New Roman 14, headings 20/18 pt bold,
     watermark on every page, small logo on page 1, no letterhead header/footer, 1-inch side margins. */
  const DOC_STYLE = {
    family: 'serif', size: 14, lineSpacing: 1, paraSpacing: 6, fitOnePage: false,
    heads: { title: 20, heading: 18, sub: 16 },
    margins: { top: 61.6, bottom: 47, left: 25.4, right: 25.4 },
    page: { header: 'none', footer: 'none', wm: 'all', wmLook: 'clear', logo: true, numbers: 'bc', numFormat: 'n', numSkipFirst: false, topPlain: 25, bottomPlain: 22 },
  };
  LS.DOC_STYLE = DOC_STYLE;
  LS.DOC_TYPES = [
    {
      id: 'doc-activity', kind: 'doc', name: 'Activity material', short: 'Activities', icon: 'book',
      desc: 'Multi-page handout or trainer copy: title, numbered activities, pictures and tables.', badge: 'Like your manual',
      fields: [], style: DOC_STYLE,
      html: `<h1 style="text-align:center">ACTIVITIES FOR TERM-1</h1>
<h1 style="text-align:center">Trainers’ Copy</h1>
<h2 style="text-align:center">(5th Year Schools)</h2>
<p><br></p>
<h2>1. Name of the activity</h2>
<p style="text-align:justify">Describe the activity here…</p>
<p><b>Objective:</b> what the students will learn.</p>
<p><b>Materials needed:</b></p>
<ul><li>Chart paper</li><li>Sketch pens</li></ul>
<p><br></p>
<h2>2. Name of the activity</h2>
<p style="text-align:justify">Describe the activity here…</p>`,
    },
    {
      id: 'doc-blank', kind: 'doc', name: 'Blank document', short: 'Document', icon: 'page',
      desc: 'Empty multi-page document with the IECE watermark and page numbers.', badge: '',
      fields: [], style: DOC_STYLE,
      html: '<h1 style="text-align:center"><br></h1><p style="text-align:justify"><br></p>',
    },
  ];

  LS.PLACEHOLDER_TEXTS = ['Type your letter here…', 'Type your letter here...', 'Describe the activity here…'];

  LS.DEFAULT_STYLE = {
    family: 'sans',      // sans = Arial/Helvetica, serif = Times New Roman
    size: 12,            // pt — matches the sample letter
    lineSpacing: 1.08,   // Word "multiple" line spacing — matches the sample letter
    paraSpacing: 15,     // pt after each paragraph (about one blank line) — for imported and blank letters.
                         // The built-in IECE letters use 0 and real blank lines, exactly like the sample.
    fitOnePage: true,    // tighten spacing (within limits) when a letter just spills onto a second page
    minSize: 10.5,       // never shrink text below this when fitting
    margins: null,       // null = use the letterhead's calibrated frame; otherwise {top,bottom,left,right} in mm
    heads: { title: 16, heading: 14, sub: 13 }, // pt — paragraph styles Title / Heading / Sub-heading (always bold)
    page: LS.DEFAULT_PAGE, // page design: header, footer, watermark and page numbers
  };

  LS.DEFAULT_SETTINGS = {
    urnPattern: 'IECE/{AY}/{SEQ2}',
    ayStartMonth: 6,           // academic year starts in June
    dateFormat: 'DD-MM-YYYY',
    filenamePattern: 'IECE_{type}_{name}',
    bodyAlign: 'left',
    formats: { pdf: true, docx: false },
  };

  LS.DATE_FORMATS = ['DD-MM-YYYY', 'DD/MM/YYYY', 'DD.MM.YYYY', 'D MMMM YYYY', 'Do MMMM YYYY', 'MMMM D, YYYY'];

  LS.ICONS = {
    badge: '<path d="M9 2h6v4H9z"/><rect x="4" y="5" width="16" height="17" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M7.5 19c.8-2 2.5-3 4.5-3s3.7 1 4.5 3"/>',
    award: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14 7 22l5-3 5 3-1.5-8"/>',
    school: '<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c3 2.5 9 2.5 12 0v-5"/><path d="M22 9v6"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>',
    handshake: '<path d="m11 17 2 2a1 1 0 0 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 0 0 3-3l-3.9-3.9a2 2 0 0 0-2.8 0l-.9.9a2 2 0 0 1-2.8-2.8L12 4.7"/><path d="m21 3-4 4M3 3l4 4M3 14l4 4 3-3"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 6 10 7 10-7"/>',
    page: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    word: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="m8 12 1.5 6 2.5-5 2.5 5L16 12"/>',
    star: '<path d="m12 2 3 7h7l-5.5 4.5 2 7.5L12 16.5 5.5 21l2-7.5L2 9h7z"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/><path d="M9 7h7M9 11h5"/>',
  };
  LS.icon = (name, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LS.ICONS[name] || LS.ICONS.page}</svg>`;
})(window.LS);

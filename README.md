# IECE Letter Studio

Makes official IECE letters on the approved letterhead in five steps, then saves them as PDF and/or Word.
It also makes longer documents with several pages, such as activity material and manuals.
It runs entirely on this computer: no internet, no installation, nothing is uploaded anywhere.

## How to open it

Double-click **`index.html`**. It opens in your web browser (Chrome or Microsoft Edge recommended).

Keep the whole `IECE Letter Studio` folder together. Copy the folder to another computer to use it there.

## The five steps

1. **Letterhead.** Pick the IECE letterhead *with* the printed MD signature and company stamp, or the clean one
   (for signing by hand). You can switch the stamp and the signature on or off separately.
   You can also upload a new letterhead design (PDF, PNG or JPG).
2. **Letter or document.** Pick a ready letter (Relieving-cum-Experience, Experience, Internship, Training,
   Offer, General, Blank), or **Import a Word file** you already wrote.
   For material with several pages, pick a **Document** (Activity material, Blank document) or
   **Import a Word document** (see *Documents* below).
3. **Write.**
   *Fill in details*: type the name, dates and so on. The letter on the right updates as you type.
   *Edit wording*: change the text itself. **✨ Auto-format** applies the house style
   (reference number centred and bold, date on the right, subject centred and bold) without changing any words.
   *Many letters from Excel*: one person per row, and every row becomes its own letter (downloaded as one ZIP file).
4. **Layout & check.** The tool lists anything that needs attention: missing details, text running
   into the logo, footer or signature, a reference number already used, names in small letters.
   Most come with a one-click fix. You can also adjust the text size, spacing and margins (with undo).
5. **Download.** Choose PDF, Word or both. The file name is made for you,
   e.g. `IECE_Experience_Letter_Radhika_Chilaka.pdf`. Each letter is recorded in the **Register**.

## Documents (activity material, manuals)

Documents are for material with several pages, like the term activity list. They start like your manual:
Times New Roman 14 pt, justified text, no letterhead header or footer, the clear IECE logo in the middle
of every page, a small IECE logo at the top of page 1 and page numbers at the bottom.

- **Headings:** in *Edit wording*, use the style box on the toolbar (Normal text, Title, Heading, Sub-heading).
  Change their sizes in step 4. A heading always stays on the same page as the text after it.
- **Contents:** the **Contents** button adds a contents page made from your headings, with page numbers.
  It updates by itself when pages move.
- **Pictures:** the **Picture** button adds a PNG or JPG. Click a picture to choose its size (25 %, 40 %, 60 % or full width).
- **Tables:** **Table lines** shows or hides the lines of the table you are in. Without lines, a table is a neat
  way to put things side by side.
- **x² / x₂** for superscript and subscript (5ᵗʰ, H₂O).
- **Importing a Word document** keeps its headings, pictures, tables, bold/italic and superscripts.
- Documents are not signed: the MD signature and stamp are switched off (you can switch them on in step 1),
  and they are not recorded in the Register unless you tick it in step 5.
  The file name comes from the first line, e.g. `IECE_Activities_For_Term_1.pdf`.

### Page design (letters and documents)

In step 4, **Page design** decides what is printed on each page:

| Option | Choices |
|---|---|
| Letterhead header (logo and name at the top) | Every page · First page only · All but first · None |
| Letterhead footer (address bar at the bottom) | Every page · First page only · Last page only · First & last · All but first · None |
| Centre logo watermark | Every page · First page only · All but first · None |
| Watermark look | Very light (as on the letterhead) · Clear IECE logo (like the activity manual) |
| Page numbers | None · Bottom centre · Bottom right, as `1`, `Page 1`, `Page 1 of 5` or `– 1 –`, optionally not on page 1 |

On pages without the header or footer, the text uses the full page. *Top/Bottom margin without header/footer*
sets how close to the edge it goes. Letters start with everything on every page, as before.

With the footer on the last page, the text on the last page stops above the footer. If it does not fit there,
the rest moves to a new page, which then becomes the last page and gets the footer.

## Good to know

- **Spacing works like your Word sample:** the built-in letters use empty lines between parts (one after the
  reference number, two around the subject, and so on). To add space in *Edit wording*, press Enter on an
  empty line. If a letter runs onto a second page, the tool first makes the empty lines shorter, and only then
  reduces line spacing or text size.
- **Reference numbers** are suggested automatically as `IECE/2026-2027/01`, `02`, … (the academic year starts in June).
  Change the pattern in **Settings**.
- **Register** (top bar): every letter issued, with search, "open a copy" and export to Excel (CSV).
- **Your work is saved as you go.** If the browser closes, the letter comes back next time.
- **Settings → Backup** saves your register, uploaded letterheads and saved letter types to one file.
  Use **Restore** to move them to another computer. Do this now and then: the data lives in this browser
  only. Clearing the browser's history/site data deletes it.
- The PDF uses the standard Arial/Helvetica or Times fonts. A few special characters cannot be printed
  in PDF (for example ₹ is printed as "Rs."); the tool tells you when this happens. The Word file keeps them.
- The Word file is laid out to match the PDF: same pages, same page breaks, same line breaks (justified text is
  squeezed the way Word does it). Word may still move a line slightly on some computers. The PDF is the exact version.
- The MD signature and company stamp are in one private file, `js/signature-stamp.js` (see below).

## The signature file, Git and sharing

The MD signature and the company stamp are kept in **one private file: `js/signature-stamp.js`**
(the original pictures are `assets/signature.png` and `assets/stamp.png`).

- Git leaves these three files out (they are listed in `.gitignore`), so they are never uploaded to GitHub.
- On a computer **without** `js/signature-stamp.js`, the tool still works: it offers only the clean letterhead,
  and letters are signed and stamped by hand.
- To print the signature and stamp on another IECE computer, copy `js/signature-stamp.js` into its `js` folder
  by hand (for example from a USB drive). Never email it, upload it or put it on a website.
- A copy hosted on a website (for example GitHub Pages) has no signature or stamp, but it does show the official
  letterhead to anyone who has the link.

## Folder contents

| Path | What it is |
|---|---|
| `index.html` | The tool. Open this. |
| `css/`, `js/` | Program files |
| `js/lib/` | Open-source libraries used offline: pdf-lib (PDF), docx (Word), JSZip, PDF.js |
| `js/assets.js`, `assets/` | Letterhead artwork and IECE logo |
| `js/signature-stamp.js` | **Private:** MD signature and company stamp (not in Git) |

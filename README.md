# InkTally

**Turn a photo of a handwritten table into Excel, without typing every box.**

Attendance sheets, stock counts, sign-in lists, delivery logs, class marks: many of them are still filled in by hand, then typed out again box by box.

InkTally gathers the marks that look alike into piles. You say what each pile means, and every matching box is filled in. On the sample sheet, 11 typed answers fill in more than 600 boxes.

![A pile of marks that look alike, waiting for one answer](docs/marks.png)

## Try it

**[Open InkTally](https://wenshen207.github.io/inktally/)** in any modern browser, on a computer or a phone. There is nothing to install and no account.

To keep your own copy, download [`dist/index.html`](dist/index.html) and double-click it. That one file is the whole tool, and it works with the internet off.

Press **Try it with a sample sheet** to see it work before using your own.

The screens and the Excel file come in **English, Bahasa Melayu and 中文**. Choose at the top right. The colours follow your device's light or dark setting.

## How it works

1. **Photo.** Choose one or more photos or scans. InkTally finds the table and straightens it.
2. **Lines.** Check the ruled lines, and say what each column holds: marks, numbers, words, or nothing you need.
3. **Marks.** Answer one pile at a time. Tap any mark that does not belong and it will be asked about again.
4. **Table.** Each answer sits under a picture of the handwriting. Yellow boxes need a second look. Paste your list of names, then download Excel.

The Excel file has the table, plus totals written as live formulas, so they update if you correct a box.

**Several sheets, one file.** Add more sheets, or open each page of a scanned PDF, and switch between them using the strip at the top. Give each a name, such as the site or the month. The Excel file then has a tab for each sheet, plus totals across all of them.

**Stop and carry on later.** Press **Save progress** to get an `.inktally` file, and **Open saved work** to pick up where you left off, on any computer. The file holds your photos, names and answers and is not locked with a password, so look after it like the paper sheets.

![The finished table, with each answer under its handwriting](docs/table.png)

**The same form every month.** After finishing a sheet, press **Save as a template**. Next time, open it with **Use a template** and the columns, headings and names are filled in for you. It can suggest your answers too, if the handwriting is the same. A template is a small file you keep; it holds no photo, but it does hold any names you choose to include.

## Why it is different

- **It does not guess what your codes mean.** There is no trained reading model. It only compares marks on your sheet with each other, so it works for any code, symbol or script.
- **You see the evidence.** Every value stays next to the ink it came from.
- **Your sheet stays with you.** The page carries a browser rule (`connect-src 'none'`) that blocks it from sending data anywhere. Nothing is kept after you close it, unless you save a file yourself. The one exception is your choice of language.

## What it cannot do yet

- **Names and sentences are not read.** You type them beside their picture, or paste a list.
- **The table needs ruled lines.** You can add lines by hand if some are missing.
- **Numbers take more answers than marks,** because digits that touch or vary a lot do not group as well.
- **PDFs work only if they are scans** saved as JPEG pages, which is common. Otherwise, take a screenshot.

Always look over the table before using it for pay or anything else that matters.

## Accuracy

Measured on made-up sheets with known answers, drawn with handwriting-style fonts, then bent, tilted, shaded and blurred. Three of the 23 use real handwritten digits from the public MNIST set. **It has not yet been measured on real sheets,** and real handwriting is likely to be harder. Reports are very welcome.

| Test sheets | Boxes | Right when every pile is accepted as shown | Right when strays are tapped out |
|---|---|---|---|
| 23 sheets used while building it | 8,896 | 99.5% | 99.9% |
| 12 darker, blurrier, more tilted photos | 5,136 | 97.6% | 99.8% |

Both columns come from a script that plays the part of the person. In the second column, every box still wrong was marked yellow.

## Work on it

```bash
npm install
npm test
npm run build     # writes dist/index.html
```

There are no runtime libraries. The parts worth knowing:

| File | What it does |
|---|---|
| `src/core/image.js` | Straightens the photo and evens out shadows |
| `src/core/grid.js` | Finds the table and follows its lines, even on bent paper |
| `src/core/cells.js` | Cuts out each box and separates ink from paper |
| `src/core/features.js` | Describes the shape of a mark |
| `src/core/cluster.js`, `session.js` | Makes the piles, suggestions and yellow warnings |
| `src/core/xlsx.js`, `report.js` | Writes the Excel file |
| `src/core/progress.js`, `template.js`, `file.js` | Saves work and templates to files, and opens them again |
| `src/app.js` | The screens |
| `src/lang.js`, `src/lang/` | The words on the screens, in each language |

`scripts/make_samples.py` draws test sheets and `npm run bench` scores them. `scripts/make_demo.mjs` cuts the small table on the start page from the attendance sample.

### Ideas that would help

- More languages, and corrections to the Malay and Chinese. Each is one file in `src/lang`
- Tables without ruled lines
- Reading printed headings
- Results from real sheets

**Never attach a real sheet to an issue.** They hold people's names and records. Cover the names, or copy the problem onto a blank sheet.

## Licence

[MIT](LICENSE). The page includes the [Atkinson Hyperlegible](https://www.brailleinstitute.org/freefont/) font, under the licence in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt). All names and numbers in the samples are invented.

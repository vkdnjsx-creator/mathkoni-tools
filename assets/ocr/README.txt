Local OCR dependencies for Hiedu attendance sheets
Tesseract.js 5.1.1 (https://github.com/naptha/tesseract.js)
Tesseract.js-core 5.1.1 (https://github.com/naptha/tesseract.js-core)
English LSTM model: @tesseract.js-data/eng 1.0.0, 4.0.0_best_int (https://github.com/naptha/tessdata, upstream Tesseract tessdata_best).
Tesseract code and upstream model are distributed under Apache-2.0; licenses and third-party bundle notices are included. The npm model wrapper declares MIT.
Files are loaded from this site's origin, without external OCR requests or student photographs.

Handwriting digit classifier (handwriting-digits.js)
A local 24x24 input, 128/64 hidden units, 10-class ReLU/softmax model.
Training source: public MNIST subset packaged as mnist@1.1.0 (https://github.com/cazala/mnist),
augmented with randomly transformed digits and procedurally drawn handwritten numeral variants.
The mnist package's MIT notice is included. Original MNIST: http://yann.lecun.com/exdb/mnist/.
No student photos, names or IDs were used as training data or included in these assets.
The classifier proposes reviewable ID candidates; the conventional OCR remains a fallback.

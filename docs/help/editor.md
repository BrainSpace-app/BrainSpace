# The card editor

The front and the back of a card are written in the card editor. It works like a small word processor, with a toolbar above each field. The same editor is used for text widgets on Home and in spaces.

You open it in two places:

- **Add cards** on a dashboard, or [[⌘N]]. Write the front and the back, then click **Add card** or press [[⌘↵]]. The fields empty again for the next card.
- An existing card: click it in a deck's card list, then click **Edit** or press E. Make your changes and click **Save**.

If the deck or one of its subdecks already has a card with the same front, a note below the front says so, and **Show card**
shows that card. Capitals and formatting make no difference. You can add or save the card anyway.

Escape closes the dialog. With changes you have not saved or added, it asks before discarding them.

Inside a field, Enter starts a new paragraph. [[⌘Z]] undoes your last change in the field, and [[⇧⌘Z]] does it again.

![Editing an Algorithms card with a toolbar for each side, a formula and bold text in the answer, the graphs tag and the deck selector.](screenshots/editor.webp)

Below the fields, a card can also get [card types](help:card-types): other ways to ask it while studying, such
as multiple choice or a cloze.

## Text and paragraph styles

The first button in the toolbar sets the style of the paragraph the cursor is in:

- **Text**: normal text
- **Heading**: a large title
- **Subheading**: a smaller title
- **Quote**: an indented quotation

Next to it are the buttons for **B** (bold, [[⌘B]]), *I* (italic, [[⌘I]]) and U (underline, [[⌘U]]). Select some text first, or turn a style on and keep typing. A button is highlighted while the text at the cursor has that style.

**More** holds strikethrough, highlight, subscript (like the 2 in H₂O) and superscript (like the 2 in x²).

**• List** makes a bulleted or a numbered list.

The alignment button lines the paragraph up on the left, in the center, on the right, or on both sides. Text without an alignment is centered, as it is on the cards.

The toolbar also works with the keyboard. Tab stops at it once, and the left and right arrows move between its buttons. Enter or the down arrow opens the focused menu, the arrow keys move in it, Enter chooses, and Escape closes it. The text you selected stays selected.

## Colors

The **A** button colors the selected text. It has two rows:

- **Text** changes the color of the letters.
- **Background** puts a light color behind them, like a marker.

There are nine colors: red, orange, amber, green, teal, blue, purple, pink and grey. The first, empty circle in each row removes the color again.

When you paste text from elsewhere, its colors are kept, except plain black or white. That way the text stays readable in both the light and the dark theme.

## Tables

To add a table, open **+ Insert** and choose a size: 2 × 2, 3 × 3 or 4 × 3. The first row is a header row.

Click into a cell to type. While the cursor is in a table, a **Table** menu appears in the toolbar:

- **Add row below**
- **Add column right**
- **Delete row**
- **Delete column**
- **Delete table**

## Formulas

Cards can show math formulas, typeset as in a textbook. They are written in LaTeX.

To add one, open **+ Insert** and choose **∑ Formula**. A dialog opens:

- Type the formula in the box. Commands, braces and numbers are colored, so they are easier to read.
- Below it, a preview shows the result as you type.
- Tick **Display formula** to put the formula on its own line, in a larger size. Otherwise it sits inside the text.
- Click **Insert**, or press [[⌘↵]].

If you select some text before you open the dialog, it starts with that text.

You can also type a formula straight into the field, as in Anki. Write an inline formula as `\( x^2 \)` and a display formula as `\[ \sum_{i=1}^n i \]`. As soon as you type the closing part, it turns into a typeset formula. In code, these delimiters stay as you wrote them.

To change a formula, click it. The same dialog opens with **Save** and **Remove**. Saving an empty formula removes it too.

## Code blocks

For programming cards, you can add code with colored syntax.

Open **+ Insert** and choose **Code block**. In the dialog:

- Paste or type the code. The Tab key indents by two spaces.
- Choose the **Language**, or leave it on **Detect automatically**.
- The preview shows the code with its colors.
- Click **Insert**, or press [[⌘↵]].

If you select some text before you open the dialog, it starts with that text. A new code block always gets an empty line below it, so you can keep writing.

To change a code block, click it. The dialog opens again with **Save** and **Remove**.

## Images and cropping

There are three ways to put a picture on a card:

- Open **+ Insert** and choose **Image**. You can pick several files at once.
- Paste an image.
- Drag an image file onto the field.

On a Mac, photos in the HEIC format, for example from an iPhone, are turned into JPEG for you. Other systems cannot read HEIC.

Before a picture goes onto the card, you can crop it:

- Drag over the image to choose the part you want to keep.
- Drag a corner to change the size of that part, or drag the part itself to move it.
- **Reset** shows the whole image again.
- Click **Crop and insert**, or **Insert uncropped** to keep the whole picture. **Cancel** leaves this image out.

With several images, the crop dialog comes once for each. GIF and SVG images are inserted as they are, without cropping.

To make a picture smaller or bigger on the card, drag the handle at its corner. It always keeps its proportions. Double-click the handle to go back to the picture's own size.

Pictures that are part of text copied from a web page are left out. Copy or save the picture itself, then paste or drop it.

## HTML view

Each field is stored as HTML, the same format Anki uses. Click **HTML** at the right end of the toolbar to see it and change it directly. Click **Editor** to go back.

The editor only shows what its toolbar can make. Anything else you write in the HTML view stays as you typed it, until you change the field in the editor again. Then the editor may leave out what it does not know.

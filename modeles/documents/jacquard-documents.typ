// Gabarits de documents de Jacquard (Typst 0.15). Jacquard s'en sert pour les PDF tirés d'un Markdown (en-tête YAML :
// gabarit, titre, couleur…) ; un agent peut aussi l'importer dans un .typ écrit à la main :
//   #import "jacquard-documents.typ": document, lettre
//   #show: document.with(titre: "Rapport de stage", gabarit: "rapport")
// Gabarits : « sobre » (défaut), « rapport » (page de garde, sommaire, sections numérotées), « lettre ».

#let gris = rgb("#5b6472")
#let police-defaut = ("Carlito", "Liberation Sans", "DejaVu Sans")

// Texte venu de Jacquard (chaîne) : les retours à la ligne deviennent des sauts de ligne ; du contenu passe tel quel.
#let lignes(x) = if type(x) == str { x.split("\n").map(l => [#l]).join(linebreak()) } else { x }

#let document(
  titre: none,
  sous-titre: none,
  auteur: none,
  date: none,
  gabarit: "sobre",
  couleur: rgb("#1f4e79"),
  page-de-garde: auto,
  sommaire: auto,
  numeros: auto,
  langue: "fr",
  police: police-defaut,
  corps,
) = {
  let rapport = gabarit == "rapport"
  let garde = if page-de-garde == auto { rapport and titre != none } else { page-de-garde and titre != none }
  let toc = if sommaire == auto { rapport } else { sommaire }
  let num = if numeros == auto { rapport } else { numeros }
  let clair = couleur.lighten(85%)

  set std.document(title: titre, author: if auteur == none { () } else { auteur })
  set text(font: police, size: 11pt, lang: langue, fill: rgb("#1d2129"))
  set par(justify: rapport, leading: 0.62em, spacing: 0.95em)
  set page(
    paper: "a4",
    margin: (x: 2.3cm, top: 2.6cm, bottom: 2.3cm),
    header: context {
      let n = counter(page).get().first()
      if titre != none and here().page() > 1 {
        set text(8.5pt, fill: gris)
        h(1fr)
        lignes(titre)
        v(-0.4em)
        line(length: 100%, stroke: 0.4pt + gris.lighten(60%))
      }
    },
    footer: context {
      if not (garde and here().page() == 1) {
        set text(8.5pt, fill: gris)
        h(1fr)
        [#counter(page).display() / #counter(page).final().first()]
        h(1fr)
      }
    },
  )

  set heading(numbering: if num { "1.1" } else { none })
  show heading: set text(fill: couleur, weight: "bold")
  show heading: set block(above: 1.4em, below: 0.7em)
  show heading.where(level: 1): set text(size: 17pt)
  show heading.where(level: 1): it => block(width: 100%, stroke: (bottom: 0.6pt + couleur.lighten(55%)), inset: (bottom: 5pt), above: 1.8em, below: 0.9em, it)
  show heading.where(level: 2): set text(size: 13.5pt)
  show heading.where(level: 3): set text(size: 11.5pt, fill: rgb("#1d2129"))
  show heading.where(level: 4): set text(size: 11pt, fill: rgb("#3a404a"), style: "italic")

  set table(
    stroke: (x, y) => (bottom: 0.4pt + luma(205), top: if y == 0 { 0.8pt + couleur } else { none }),
    inset: (x: 7pt, y: 5pt),
    fill: (x, y) => if y == 0 { clair },
  )
  show table.cell.where(y: 0): set text(weight: "bold", fill: couleur.darken(10%))
  show table: set text(size: 10pt)
  show table: set par(justify: false)
  set figure(gap: 0.7em)
  show figure: set block(above: 1.2em, below: 1.2em)
  show figure.caption: set text(9pt, fill: gris, style: "italic")
  show figure.where(kind: table): set figure.caption(position: top)
  set figure.caption(separator: [ — ])
  show quote.where(block: true): it => block(
    inset: (left: 12pt, y: 3pt),
    stroke: (left: 2pt + couleur.lighten(45%)),
    text(fill: gris, style: "italic", it.body),
  )
  show raw: set text(font: ("DejaVu Sans Mono",), size: 9pt)
  show raw.where(block: true): block.with(fill: luma(246), inset: 8pt, radius: 3pt, width: 100%)
  show link: set text(fill: couleur)
  set list(marker: ([•], [–], [·]), indent: 0.4em)
  set enum(indent: 0.4em)
  show footnote.entry: set text(9pt)

  if garde {
    page(header: none, footer: none)[
      #v(24%)
      #block(width: 100%, stroke: (left: 4pt + couleur), inset: (left: 16pt, y: 6pt))[
        #text(30pt, weight: "bold", fill: couleur, lignes(titre))
        #if sous-titre != none { v(0.4em); text(15pt, fill: gris, lignes(sous-titre)) }
      ]
      #v(1fr)
      #set text(11pt, fill: gris)
      #if auteur != none { lignes(auteur); linebreak() }
      #if date != none { lignes(date) }
      #v(2cm)
    ]
    counter(page).update(1)
  } else if titre != none {
    block(below: 1.4em)[
      #text(24pt, weight: "bold", fill: couleur, lignes(titre))
      #if sous-titre != none { v(0.2em); text(13pt, fill: gris, lignes(sous-titre)) }
      #if auteur != none or date != none {
        v(0.3em)
        set text(10pt, fill: gris)
        (auteur, date).filter(x => x != none).map(lignes).join([ · ])
      }
      #v(0.2em)
      #line(length: 100%, stroke: 0.6pt + couleur.lighten(55%))
    ]
  }

  if toc {
    show outline.entry.where(level: 1): set text(weight: "bold")
    outline(title: "Sommaire", depth: 3, indent: auto)
    if garde or rapport { pagebreak(weak: true) }
  }

  corps
}

#let lettre(
  expediteur: none,
  destinataire: none,
  lieu: none,
  date: none,
  objet: none,
  reference: none,
  signature: none,
  couleur: rgb("#1f4e79"),
  langue: "fr",
  police: police-defaut,
  corps,
) = {
  set std.document(title: if objet != none { objet } else { none })
  set text(font: police, size: 11pt, lang: langue, fill: rgb("#1d2129"))
  set par(justify: true, leading: 0.62em, spacing: 1.05em)
  set page(paper: "a4", margin: (x: 2.5cm, top: 2.2cm, bottom: 2.3cm), footer: context {
    if counter(page).final().first() > 1 {
      set text(8.5pt, fill: gris)
      h(1fr)
      [#counter(page).display() / #counter(page).final().first()]
      h(1fr)
    }
  })
  show link: set text(fill: couleur)

  if expediteur != none { block(text(10.5pt, lignes(expediteur))) }
  v(1.1cm)
  if destinataire != none { pad(left: 55%, lignes(destinataire)) }
  v(0.9cm)
  if lieu != none or date != none {
    align(right, [#if lieu != none [#lignes(lieu), ]#if date != none [le #lignes(date)]])
  }
  v(0.6cm)
  if reference != none { [*Réf. :* #lignes(reference)]; linebreak() }
  if objet != none { [*Objet :* #lignes(objet)] }
  v(0.8cm)
  corps
  if signature != none {
    v(1cm)
    pad(left: 55%, lignes(signature))
  }
}

# VEML 3.1 Example

A minimal, fully self-contained sample world (primitive entities only — no
external assets) demonstrating the two constructs introduced in VEML 3.1:

- **`link`** — an optional world-to-world hyperlink on any entity
  (`<link href="…">label</link>`). An entity carrying a link is a portal:
  runtimes render a navigation affordance with the label and navigate to
  `href` on activation. The purple cube here links to the Gullfoss sample.
- **`spawn`** — an optional player start point on `environment`
  (`position` + `rotation`). Runtimes apply the yaw (heading) component of
  the rotation quaternion to the viewer.

The document is authored in the VEML 3.1 namespace
(`http://www.fivesqd.com/schemas/veml/3.1`) and validates against
`Specs/VEML/VEML.xsd`:

```bash
xmllint --schema Specs/VEML/VEML.xsd Demos/World-Samples/VEML31-Example/index.veml --noout
```

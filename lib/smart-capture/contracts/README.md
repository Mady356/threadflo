# Threadflo Smart Capture v2 + Clothing Breakdown v1

A proposed implementation brief and reference data contract for invoice capture, product images and saree-first clothing attributes. This package does not modify the Threadflo repository or claim that scanning/vision accuracy has been tested.

## Start here

Give your coding agent `IMPLEMENTATION_PROMPT.md` with this complete folder available in the repository/workspace. Read `CLOTHING_SCHEMA.md` for the human-readable model and vocabulary rules. Reconcile the proposal with the actual current branch before implementing migrations.

## Files

| File | Purpose |
|---|---|
| `IMPLEMENTATION_PROMPT.md` | Complete execution prompt for the coding agent |
| `CLOTHING_SCHEMA.md` | Human-readable schema, source rules, category templates and every seeded field |
| `clothing-vocabulary.v1.json` | Versioned registry: 40 available fields, 19 eligible for image-only suggestions |
| `clothing-profile.schema.json` | Canonical sparse profile snapshot: components, regions, evidence, observations and review events |
| `visual-proposal.schema.json` | Restricted untrusted vision response; no permissions, catalogue acceptance or business writes |
| `capture-asset.schema.json` | Immutable acquired source and separate processed assets |
| `VISION_ANALYSIS_PROMPT.md` | Starting instructions for the visual-analysis adapter |
| `examples/` | Six fictional JSON fixtures, not actual image/model results |
| `validate_contract.py` | Offline reference checks and accepted-value projection |
| `tests/test_contract.py` | Regression tests for selected contract invariants |
| `build_contracts.py` / `build_examples.py` | Reproduce the generated schemas, vocabulary and fixtures |
| `SOURCES.md` | Source/design references and limits |
| `validation-report.json` | Results actually run in the preparation environment |

## Run reference checks

Tested with Python 3.13.5, jsonschema 4.26.0 and pytest 9.0.2. Use the requirements file in a local virtual environment; adapt production dependencies to the existing repository rather than installing another stack.

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-reference.txt
pytest -q
python validate_contract.py profile examples/saree.partial-profile.json
python validate_contract.py visual examples/visual.raw-proposal.json
python validate_contract.py capture examples/invoice.capture-asset.json
```

The schema files use JSON Schema Draft 2020-12. Validators/provider structured-output APIs may support different subsets: use an explicit adapter and keep server-side canonical validation. `$id` URNs identify local contracts, not hosted APIs; no network fetch is required by these files.

## Important limits

JSON validation cannot authenticate a user, verify a supplier statement, inspect physical fabric, locate a source object in storage, calibrate a photograph or prove that a model's bounding box is correct. The reference validator checks shape and selected local invariants only. Add server authorisation, database concurrency checks, evidence existence and real scanner/model evaluation in the application.

The fixture asset IDs, hashes, source text and model versions are deliberately fictional. No source images or invoice PDFs are included and no model was run against those fixtures. A passing schema test is not a product-attribute accuracy result.

A catalogue acceptance decision preserves the observation's basis. It never turns supplier-declared silk into certified pure silk. This is an operational v1 vocabulary, not a comprehensive textile standard.

No fonts, production credentials or private repository code are included.

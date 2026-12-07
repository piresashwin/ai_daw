# Milestone 0: model check

This tests whether a model can drive the DAW through its command catalog. It sends 50 requests to the model: the 20 composer scenarios from the spec and 30 short commands. Each request runs against a **mock DAW**, an in-memory session that behaves like the C++ audio host, so you don't need Tracktion to run it. Every result is checked automatically.

Pass bar from the spec: **at least 90% valid tool calls**. The scenario pass rate shows how much music skill the model has on top of that.

## Run it with LM Studio

1. In LM Studio, download and load the model (for example `google/gemma-4-e2b` or a Qwen3 model).
2. Set the context length to **at least 16k**, because the tool list is long.
3. Start the server: **Developer → Start Server** (default `http://localhost:1234`).
4. In this folder:

```bash
node run.mjs --model google/gemma-4-e2b
```

Requires Node 18 or newer. There are no npm packages to install.

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `--model` | `google/gemma-4-e2b` | Model id exactly as LM Studio shows it |
| `--base` | `http://localhost:1234/v1` | Any OpenAI-compatible server (LM Studio, Ollama, a cloud provider) |
| `--key` | `lm-studio` | API key (only needed for cloud providers) |
| `--only` | all | Run some cases: `C1,C4`, or `C` for all scenarios, `S` for all short commands |
| `--max-steps` | 15 | Model turns allowed per case |
| `--temperature` | 0.2 | Sampling temperature |
| `--timeout` | 300 | Seconds per model request |

Examples:

```bash
node run.mjs --model google/gemma-4-e2b --only S        # quick: 30 short commands
node run.mjs --model qwen/qwen3-4b --only C              # 20 composer scenarios
node run.mjs --model google/gemma-4-e2b --only C9,C11    # a couple of cases
```

## Output

Each run writes two files to `results/`:

- `<model>_<time>.md`: a summary table with pass/fail and the reason for each case
- `<model>_<time>.json`: everything, including every tool call, its arguments and the final answer, for debugging

## Files

| File | What it is |
| --- | --- |
| `catalog.mjs` | Command catalog as tool definitions (JSON schemas). Mirrors the spec |
| `prompt.mjs` | System prompt for the agent. Tune this between runs |
| `daw.mjs` | Mock DAW and the test sessions (fixtures) each case starts from |
| `scenarios.mjs` | The 50 test cases and their automatic checks |
| `validate.mjs` | Checks each tool call's arguments against its schema |
| `run.mjs` | Runs the agent loop and writes the reports |

## Reading the results

- **Valid tool calls:** calls the model made with a real tool name and arguments that match the schema. Below 90% means the model or the prompt isn't ready for the real DAW.
- **Short commands (S1–S30):** basic control. A usable model should pass most of these.
- **Composer scenarios (C1–C20):** music skill. Small models will fail many of these. That's expected, and it shows where `music_tools` (code-based helpers) need to carry the load.
- The automatic checks are strict but simple. Open the JSON for failures before concluding the model got it wrong.

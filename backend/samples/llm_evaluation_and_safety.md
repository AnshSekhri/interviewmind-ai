# LLM Evaluation and Safety Notes

## Building an evaluation dataset

A reliable evaluation starts with a golden dataset of representative inputs with reference answers or scoring rubrics. The dataset should include typical requests, difficult edge cases and adversarial inputs. It should be versioned and run automatically on every change to the prompt, model or retrieval configuration so that regressions are caught before release.

## LLM-as-judge

Using a language model to grade outputs scales better than human review but has known biases. Judges tend to prefer longer answers, to prefer the first option in pairwise comparisons, and to favour outputs written by themselves. These effects are reduced by using explicit rubrics, randomising the order of options, and averaging several judgements. Judge scores should be calibrated against a sample of human labels to confirm that they agree.

## Prompt injection

Prompt injection occurs when untrusted text contains instructions that the model follows as if they came from the developer. Direct injection arrives in the user's own message, while indirect injection arrives through retrieved documents, web pages or tool outputs. No prompt-only defence is fully reliable. Layered defences include clearly delimiting untrusted content and instructing the model to treat it as data, giving tools the least privilege they need, requiring human approval for risky actions, and filtering or monitoring outputs.

## Reducing hallucinations

Hallucinations are confident statements that are not supported by the source material or by fact. Mitigations include grounding answers in retrieved documents, requiring citations, allowing the model to say that it does not know, and verifying claims against sources after generation. Hallucination rate should be measured on a labelled sample and tracked over time rather than assumed to be solved.

## Observability and privacy

Production systems should trace every request, including the prompt version, retrieved passages, tool calls, latency and token cost. Logs can contain personal data, so sensitive fields should be redacted before storage, retention periods should be short, and access should be restricted and audited.

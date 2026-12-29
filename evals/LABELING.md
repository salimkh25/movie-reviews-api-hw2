# Labelling guide

The dataset has two parts. `dev.json` (20 reviews) is used while improving keywords and prompts. `test.json` (40 reviews) is used only for the final measurement, and nothing is changed because of its results.

The reviews are original texts about invented movies, drafted with AI. **A person checks every label**, and only then is `verified` set to `true`. The runner prints a warning while unverified cases remain.

These are the same definitions the model gets in its prompt:

| Field                          | Rule                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Aspect: `positive`, `negative` | The writer gives an opinion about this aspect                                                                    |
| Aspect: `mixed`                | Both praise and criticism of the same aspect                                                                     |
| Aspect: `not_mentioned`        | No opinion about this aspect. General praise ("loved it") is not about any aspect                                |
| `isSpoiler`                    | `true` only if a significant plot event is revealed: an ending, a twist or a death. The premise is not a spoiler |
| `overallSentiment`             | The writer's overall opinion; `neutral` if none is given                                                         |
| `isMismatch`                   | Follows from the rating and `overallSentiment` by the rule in `ratingMismatch.ts`                                |

What belongs to each aspect:

- **acting**: performances, casting
- **plot**: story, script, dialogue, ending
- **directing**: the director's choices, pacing, staging
- **cinematography**: camera, lighting, the look of the image
- **music**: score, songs, soundtrack

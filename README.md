# Dictation

Node-based push-to-talk dictation daemon with optional LLM post-processing.

By default, an audio cue is played when recording starts and when stop processing finishes.

## Why this shape

Your current shell scripts are good at the simple case, but the behavior you want next is stateful:

- one long-running process owns recording state
- press and release can stay thin and reliable
- the post-transcription pipeline can branch by mode
- the LLM backend can swap between OpenAI and Ollama without rewriting the control flow

## Commands

```bash
npm run start
npm run stop
npm run status
npm run restart
npm run mode -- programming
```

The first client command starts the background daemon automatically if it is not already running.

## Modes

- `raw`: skip the LLM and type cleaned transcript directly
- `programming`: rewrite for software engineering context
- `chat`: rewrite for general written communication

The selected mode is persisted in `/tmp/dictation-ptt-state.json`.
The selected mode is persisted in `~/.config/dictation.json` and survives daemon restarts.

## Environment

### Whisper

```bash
export DICTATION_WHISPER_URL=http://127.0.0.1:9001/inference
```

### Recording and typing

```bash
export DICTATION_AUDIO_INPUT_FORMAT=pulse
export DICTATION_AUDIO_INPUT_DEVICE=default
export DICTATION_MIN_DURATION_MS=200
export DICTATION_TYPE_ENABLED=true
```

### Audio cues

```bash
export DICTATION_SOUNDS_ENABLED=true
export DICTATION_SOUND_PLAYER_BIN=ffplay
export DICTATION_SOUND_PLAYER_ARGS="-autoexit -nodisp -loglevel quiet"
export DICTATION_START_SOUND=/usr/share/sounds/freedesktop/stereo/message.oga
export DICTATION_STOP_SOUND=/usr/share/sounds/freedesktop/stereo/message.oga
```

### LLM provider

Default provider is `ollama`, using model `gemma3:4b-it-qat`.

#### OpenAI

```bash
export DICTATION_LLM_PROVIDER=openai
export OPENAI_API_KEY=...
export DICTATION_OPENAI_MODEL=gpt-4.1-mini
```

#### Ollama

```bash
export DICTATION_LLM_PROVIDER=ollama
export OLLAMA_BASE_URL=http://127.0.0.1:11434
export DICTATION_OLLAMA_MODEL=qwen2.5:7b-instruct
```

## Suggested `~/bin` wrappers

Keep your keybindings pointed at two tiny scripts:

`~/bin/whisper-ptt-start`

```bash
#!/usr/bin/env bash
exec node /home/rafael/repos/dictation/src/cli.js start
```

`~/bin/whisper-ptt-stop`

```bash
#!/usr/bin/env bash
exec node /home/rafael/repos/dictation/src/cli.js stop
```

If you want mode shortcuts, add extra wrappers such as:

```bash
#!/usr/bin/env bash
exec node /home/rafael/repos/dictation/src/cli.js mode programming
```

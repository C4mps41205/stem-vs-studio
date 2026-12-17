# Audio Playback and Waveforms

## Playback URLs

Authenticated clients request `GET /api/files/:fileId/url`. The API checks that the
file belongs to the caller, is uploaded, and exists in the configured S3-compatible
bucket before returning a signed `GET` URL:

```json
{
  "fileId": "uuid",
  "objectKey": "users/.../source.wav",
  "url": "https://storage.example/...",
  "expiresInSeconds": 3600
}
```

The URL is temporary and grants access only to that object. If a storage request
returns an expiration/authorization response, request a new URL from the API; the API
does not return raw object access/secret keys or make files public. The API's
`FILE_URL_TTL_SECONDS` setting defaults to 3600 seconds.

## Waveform API

Authenticated clients request `GET /api/files/:fileId/waveform`. The file must be an
uploaded source or stem owned by the caller. Waveforms are stored beside their audio
object as `<audio-object-key>.waveform-v1.json` and registered in `file_objects` with
the existing `waveform_peaks` purpose. The API reads and validates the bounded JSON
artifact before returning it:

```json
{
  "fileId": "uuid",
  "waveform": {
    "version": 1,
    "algorithm": "ffmpeg-mono-peak-v1",
    "durationMs": 180000,
    "normalization": "global_peak",
    "peaks": [0.12, 0.48, 1]
  }
}
```

`peaks` contains between 1 and 2048 finite numbers in `[0, 1]`. Each value is the
maximum absolute sample in its time bucket after FFmpeg resamples the audio to a
1 kHz mono stream. Values are divided by the largest bucket peak across the file and
rounded to six decimal places; a silent file contains only zeroes. Samples are
aggregated incrementally, so memory use does not scale with audio duration. Version
and algorithm changes require a new artifact key/version.

Missing waveform data (including a database record whose object is no longer present)
returns `404 waveform_not_found`; clients should continue without a waveform and may
retry after processing completes. Oversized, malformed, or unsupported artifacts
return `502 waveform_invalid` rather than being passed through to the browser.

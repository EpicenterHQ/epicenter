//! The two sounds around a recording: a rising note as it starts and a
//! falling one as it stops, so a person looking at another app hears both.
//! Each is a sine wave made here, so there is no audio file to ship, and
//! the microphone says when each is due (`microphone.rs`).
//!
//! Each note opens the default output on a thread of its own and closes it
//! once the output has taken the whole note, however late it started. An output left open counts as an app playing sound,
//! and media pause would then take Whispering itself for music to resume.
//! An output that will not open, or takes no float samples, plays nothing:
//! no sound is better than a recording that fails over one.

use std::f32::consts::TAU;
use std::sync::mpsc;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

use crate::microphone::Sound;

/// How long a note sounds, in seconds.
const LENGTH: f32 = 0.15;

/// How much silence the output is given after the note before it closes,
/// in seconds, so what it has buffered is played to the end.
const TAIL: f32 = 0.1;

/// The longest an output is kept open, for one that stops asking for sound.
const GIVE_UP: Duration = Duration::from_secs(3);

/// The note `sound` at `at` seconds in, from -1 to 1: it slides between
/// 587 and 880 hertz in under a tenth of a second, up to start and down to
/// stop, rising fast and fading out. `phase` is where the wave is, in turns.
fn sample(sound: Sound, at: f32, rate: f32, phase: &mut f32) -> f32 {
    let (from, to) = match sound {
        Sound::Start => (587.0_f32, 880.0_f32),
        Sound::Stop => (880.0, 587.0),
    };
    let hertz = from * (to / from).powf((at / 0.09).min(1.0));
    *phase = (*phase + hertz / rate).fract();
    let gain = (at / 0.01).min(1.0) * (1.0 - at / LENGTH).max(0.0);
    0.12 * gain * (*phase * TAU).sin()
}

/// Play `sound`, and answer at once.
pub fn play(sound: Sound) {
    std::thread::spawn(move || {
        let Some(device) = cpal::default_host().default_output_device() else {
            return;
        };
        let Ok(config) = device.default_output_config().map(|config| config.config()) else {
            return;
        };
        let (rate, channels) = (config.sample_rate as f32, config.channels as usize);
        let (mut frame, mut phase) = (0_u32, 0.0);
        // The output keeps its own time: a slow one (Bluetooth waking up)
        // asks for the note late, and is done when it has taken all of it.
        let last = ((LENGTH + TAIL) * rate) as u32;
        let (done, taken) = mpsc::channel();
        let write = move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
            for samples in data.chunks_mut(channels) {
                samples.fill(sample(sound, frame as f32 / rate, rate, &mut phase));
                frame += 1;
            }
            if frame >= last {
                let _ = done.send(());
            }
        };
        let Ok(stream) = device.build_output_stream(config, write, |_| {}, None) else {
            return;
        };
        if stream.play().is_ok() {
            let _ = taken.recv_timeout(GIVE_UP);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One note at 48 kHz, as the output would get it.
    fn note(sound: Sound) -> Vec<f32> {
        let mut phase = 0.0;
        (0..(48_000.0 * LENGTH) as u32)
            .map(|frame| sample(sound, frame as f32 / 48_000.0, 48_000.0, &mut phase))
            .collect()
    }

    /// How many times the wave crosses zero going up in `samples`.
    fn cycles(samples: &[f32]) -> usize {
        let rising = |pair: &&[f32]| pair[0] <= 0.0 && pair[1] > 0.0;
        samples.windows(2).filter(rising).count()
    }

    #[test]
    fn a_note_starts_and_ends_in_silence_and_is_never_loud() {
        for sound in [Sound::Start, Sound::Stop] {
            let note = note(sound);
            assert!(note[0].abs() < 0.001 && note[note.len() - 1].abs() < 0.001);
            assert!(note.iter().all(|sample| sample.abs() <= 0.12));
            assert!(note.iter().any(|sample| sample.abs() > 0.05));
        }
    }

    #[test]
    fn the_start_note_rises_and_the_stop_note_falls() {
        // The first and last 50 ms of each: more cycles where it is higher.
        let (start, stop) = (note(Sound::Start), note(Sound::Stop));
        assert!(cycles(&start[..2400]) < cycles(&start[4800..]));
        assert!(cycles(&stop[..2400]) > cycles(&stop[4800..]));
    }
}

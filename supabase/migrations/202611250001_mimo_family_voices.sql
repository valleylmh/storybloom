-- Existing Bailian consent and provider resources remain identifiable for withdrawal.
alter table public.family_character_voices
  add column if not exists sample_sha256 text,
  alter column target_model set default 'mimo-v2.5-tts-voiceclone',
  drop constraint if exists family_character_voices_target_model_check,
  drop constraint if exists family_character_voices_ready_voice_id_check;

alter table public.family_character_voices
  add constraint family_character_voices_target_model_check
    check (target_model in ('qwen-audio-3.0-tts-plus', 'mimo-v2.5-tts-voiceclone')),
  add constraint family_character_voices_ready_voice_id_check check (
    status <> 'ready' or
    (target_model = 'qwen-audio-3.0-tts-plus' and nullif(trim(voice_id), '') is not null) or
    (target_model = 'mimo-v2.5-tts-voiceclone'
      and voice_id is null and consent_version = 'mimo-2026-11'
      and sample_sha256 is not null and sample_sha256 ~ '^[0-9a-f]{64}$'
      and lower(sample_audio_path) ~ '\.(wav|mp3)$')
  );

comment on column public.family_character_voices.sample_sha256 is
  'Service-only fingerprint of the exact recording authorized for MiMo inference.';

-- Serialize a new binding with acquisition of the account deletion lock.
-- The lock table's user FK takes KEY SHARE on the same auth.users row.
create or replace function public.check_mimo_family_voice_binding()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from auth.users where id = new.user_id for update;
  if exists (select 1 from public.account_voice_deletion_locks where user_id = new.user_id) then
    raise exception 'account_voice_deletion_locked' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.check_mimo_family_voice_binding() from public, anon, authenticated;
drop trigger if exists family_character_voices_check_mimo_binding on public.family_character_voices;
create trigger family_character_voices_check_mimo_binding
before insert or update of sample_audio_path, consent_version, sample_sha256 on public.family_character_voices
for each row when (new.target_model = 'mimo-v2.5-tts-voiceclone' and new.status = 'ready')
execute function public.check_mimo_family_voice_binding();

-- Four buckets took a file of any size and type, and any signed-in account (even one still waiting for approval)
-- could fill its avatars folder. The app sends these as JPEGs; nothing uploads to `attachments` now.
update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'] where id in ('avatars', 'marketplace');
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg'] where id = 'gallery';
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg', 'image/png', 'application/pdf']
 where id = 'attachments';

drop policy "profile photos: upload to your own folder" on storage.objects;
create policy "profile photos: upload to your own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and app.school_role() is not null and (storage.foldername(name))[1] = auth.uid()::text);

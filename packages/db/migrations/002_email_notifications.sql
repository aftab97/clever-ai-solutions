-- Booking confirmations by email (demo businesses): notifications can now be emails.
alter table notifications drop constraint if exists notifications_channel_check;
alter table notifications add constraint notifications_channel_check check (channel in ('sms', 'voice', 'email'));

-- Properties for sale alongside rentals (17 Dec 2026).
-- listing_type decides which price applies: rent_pcm for 'rent', price for 'sale'.
alter table la_properties add column if not exists listing_type text not null default 'rent';
alter table la_properties drop constraint if exists la_properties_listing_type_check;
alter table la_properties add constraint la_properties_listing_type_check check (listing_type in ('rent', 'sale'));
alter table la_properties add column if not exists price int;                -- asking price in GBP (sales)
alter table la_properties add column if not exists price_qualifier text;     -- 'Guide price', 'Offers over', 'OIRO'...
alter table la_properties add column if not exists tenure text;              -- freehold / leasehold / share of freehold
alter table la_properties alter column rent_pcm drop not null;

alter table la_properties drop constraint if exists la_properties_status_check;
alter table la_properties add constraint la_properties_status_check
  check (status in ('available', 'let_agreed', 'withdrawn', 'under_offer', 'sold_stc'));

alter table la_properties drop constraint if exists la_properties_price_check;
alter table la_properties add constraint la_properties_price_check check (
  (listing_type = 'rent' and rent_pcm is not null) or (listing_type = 'sale' and price is not null));

create index if not exists la_properties_type_idx on la_properties (business_id, listing_type, status);

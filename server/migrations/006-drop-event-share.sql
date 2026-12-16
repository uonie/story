-- EVENT was merged into WIKI: share bit 16 is retired and never reused. Audit rows keep their historical masks.
UPDATE udon_share_grant SET modules = modules & ~16 WHERE modules & 16 <> 0;
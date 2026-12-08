CREATE TABLE user_avatars (
    user_id UUID PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    version UUID NOT NULL,
    image BYTEA NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 262144)
);

package com.swiftroute.authservice.service;

import java.awt.Color;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

import com.swiftroute.authservice.exception.AppException;
import com.swiftroute.authservice.exception.ErrorCode;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class UserAvatarService {

    private static final int MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
    private static final int AVATAR_SIZE = 320;

    private final JdbcClient jdbc;

    public Optional<byte[]> find(UUID userId) {
        return jdbc.sql("SELECT image FROM user_avatars WHERE user_id = :userId")
                .param("userId", userId).query((rs, row) -> rs.getBytes(1)).optional();
    }

    public Map<UUID, UUID> findVersions(Collection<UUID> userIds) {
        if (userIds.isEmpty()) return Map.of();

        return jdbc.sql("SELECT user_id, version FROM user_avatars WHERE user_id IN (:userIds)")
                .param("userIds", userIds).query(rs -> {
                    Map<UUID, UUID> versions = new HashMap<>();
                    while (rs.next()) {
                        versions.put(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class));
                    }
                    return versions;
                });
    }

    public byte[] replace(UUID userId, InputStream upload) throws IOException {
        byte[] image = normalize(upload);
        jdbc.sql("""
                INSERT INTO user_avatars (user_id, version, image) VALUES (:userId, :version, :image)
                ON CONFLICT (user_id) DO UPDATE SET version = EXCLUDED.version, image = EXCLUDED.image
                """).param("userId", userId).param("version", UUID.randomUUID()).param("image", image).update();
        return image;
    }

    static byte[] normalize(InputStream upload) throws IOException {
        byte[] source = upload.readNBytes(MAX_UPLOAD_BYTES + 1);
        if (source.length == 0 || source.length > MAX_UPLOAD_BYTES) throw invalidImage();

        BufferedImage original;
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(source))) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw invalidImage();
            var reader = readers.next();
            try {
                reader.setInput(input, true, true);
                String format = reader.getFormatName();
                if (!"JPEG".equalsIgnoreCase(format) && !"PNG".equalsIgnoreCase(format)) throw invalidImage();

                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                if (width < 1 || height < 1 || width > 12_000 || height > 12_000
                        || (long) width * height > 60_000_000) throw invalidImage();

                int side = Math.min(width, height);
                int step = Math.max(1, side / (AVATAR_SIZE * 2));
                var read = reader.getDefaultReadParam();
                read.setSourceRegion(new java.awt.Rectangle((width - side) / 2, (height - side) / 2, side, side));
                read.setSourceSubsampling(step, step, 0, 0);
                original = reader.read(0, read);
            } finally {
                reader.dispose();
            }
        } catch (IOException | IllegalArgumentException ex) {
            throw invalidImage();
        }

        var square = new BufferedImage(AVATAR_SIZE, AVATAR_SIZE, BufferedImage.TYPE_INT_RGB);
        var graphics = square.createGraphics();
        try {
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            graphics.drawImage(original, 0, 0, AVATAR_SIZE, AVATAR_SIZE, null);
        } finally {
            graphics.dispose();
        }
        var output = new ByteArrayOutputStream();
        if (!ImageIO.write(square, "jpeg", output)) throw new IOException("JPEG encoder unavailable");
        return output.toByteArray();
    }

    private static AppException invalidImage() {
        return new AppException(ErrorCode.VALIDATION_ERROR);
    }
}

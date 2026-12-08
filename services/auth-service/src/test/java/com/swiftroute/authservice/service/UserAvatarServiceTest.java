package com.swiftroute.authservice.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;

import javax.imageio.ImageIO;

import org.junit.jupiter.api.Test;

import com.swiftroute.authservice.exception.AppException;

class UserAvatarServiceTest {

    @Test
    void normalizesPortraitsToASquareJpegFromTheCenter() throws Exception {
        var source = new BufferedImage(100, 400, BufferedImage.TYPE_INT_RGB);
        var graphics = source.createGraphics();
        try {
            graphics.setColor(Color.BLUE);
            graphics.fillRect(0, 150, 100, 100);
        } finally {
            graphics.dispose();
        }
        var png = new ByteArrayOutputStream();
        ImageIO.write(source, "png", png);

        byte[] normalized = UserAvatarService.normalize(new ByteArrayInputStream(png.toByteArray()));

        assertThat(normalized.length).isLessThan(262144);
        try (var input = ImageIO.createImageInputStream(new ByteArrayInputStream(normalized))) {
            var reader = ImageIO.getImageReaders(input).next();
            try {
                reader.setInput(input);
                assertThat(reader.getFormatName()).isEqualToIgnoringCase("JPEG");
                var square = reader.read(0);
                assertThat(square.getWidth()).isEqualTo(320);
                assertThat(square.getHeight()).isEqualTo(320);
                assertThat(new Color(square.getRGB(160, 5)).getBlue()).isGreaterThan(240);
            } finally {
                reader.dispose();
            }
        }
    }

    @Test
    void rejectsFilesThatCannotBeStoredAsAvatars() {
        assertThatThrownBy(() -> UserAvatarService.normalize(new ByteArrayInputStream(new byte[] { 1, 2, 3 })))
                .isInstanceOf(AppException.class);
        assertThatThrownBy(() -> UserAvatarService.normalize(new ByteArrayInputStream(new byte[8 * 1024 * 1024 + 1])))
                .isInstanceOf(AppException.class);
    }
}

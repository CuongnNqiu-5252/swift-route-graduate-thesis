package com.swiftroute.orderservice.service;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.regex.Pattern;

import javax.imageio.ImageIO;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import com.cloudinary.Cloudinary;
import com.cloudinary.utils.ObjectUtils;
import com.swiftroute.orderservice.dto.response.FileUploadResponse;
import com.swiftroute.orderservice.exception.AppException;
import com.swiftroute.orderservice.exception.ErrorCode;

import lombok.extern.slf4j.Slf4j;

@Service
@Slf4j
public class CloudinaryService {

    private static final int MAX_SIGNATURE_BYTES = 1024 * 1024;
    private final Cloudinary cloudinary;
    private final HttpClient mediaClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(4))
            .build();

    @Autowired
    public CloudinaryService(@Autowired(required = false) Cloudinary cloudinary) {
        this.cloudinary = cloudinary;
    }

    /**
     * Upload an image to Cloudinary in folder 'swiftroute/evidence'.
     * Evidence uploads fail closed when durable storage is unavailable. Returning a
     * demo URL would create a false proof-of-delivery record.
     */
    public FileUploadResponse uploadImage(MultipartFile file, String folder) {
        if (file == null || file.isEmpty()) {
            throw new AppException(ErrorCode.INVALID_EVIDENCE_FILE);
        }

        String contentType = file.getContentType();
        if (file.getSize() > 10L * 1024 * 1024
                || contentType == null
                || !(contentType.equalsIgnoreCase("image/jpeg")
                        || contentType.equalsIgnoreCase("image/png")
                        || contentType.equalsIgnoreCase("image/webp"))) {
            throw new AppException(ErrorCode.INVALID_EVIDENCE_FILE);
        }

        String targetFolder = (folder != null && !folder.isBlank())
                ? "swiftroute/" + folder.trim()
                : "swiftroute/evidence";

        if (cloudinary == null) {
            log.error("Evidence upload rejected because Cloudinary is not configured");
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        }

        try {
            Map<?, ?> uploadResult = cloudinary.uploader().upload(
                    file.getBytes(),
                    ObjectUtils.asMap(
                            "folder", targetFolder,
                            "resource_type", "image"));

            String secureUrl = (String) uploadResult.get("secure_url");
            String publicId = (String) uploadResult.get("public_id");
            String format = (String) uploadResult.get("format");
            Number bytes = (Number) uploadResult.get("bytes");

            if ((secureUrl == null || secureUrl.isBlank()) || publicId == null || publicId.isBlank()) {
                log.error("Cloudinary returned an incomplete evidence upload result");
                throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
            }

            log.info("Uploaded image to Cloudinary: publicId={}, url={}", publicId, secureUrl);

            return new FileUploadResponse(
                    secureUrl,
                    publicId,
                    format != null ? format : "jpg",
                    bytes != null ? bytes.longValue() : file.getSize(),
                    file.getOriginalFilename(),
                    Instant.now());
        } catch (IOException e) {
            log.error("Failed to upload image to Cloudinary", e);
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        }
    }

    public void deleteCustomFieldImage(String publicId) {
        requireStorage();
        if (!publicId.startsWith("swiftroute/custom-fields/")) {
            throw new AppException(ErrorCode.INVALID_EVIDENCE_FILE);
        }
        try {
            var result = cloudinary.uploader().destroy(publicId, ObjectUtils.asMap(
                    "resource_type", "image", "invalidate", true));
            if (!java.util.Set.of("ok", "not found").contains(result.get("result"))) {
                throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
            }
        } catch (IOException e) {
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        }
    }

    public void verifyDeliveryPhoto(String url) {
        requireStorage();
        String prefix = "https://res.cloudinary.com/" + cloudinary.config.cloudName + "/image/upload/";
        if (!url.startsWith(prefix)
                || !Pattern.matches("v[0-9]+/swiftroute/[A-Za-z0-9_/-]+\\.(?i:jpe?g|png|webp)",
                        url.substring(prefix.length()))) {
            throw new AppException(ErrorCode.INVALID_EVIDENCE_FILE);
        }

        var response = fetch(HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(8))
                .method("HEAD", HttpRequest.BodyPublishers.noBody())
                .build(), HttpResponse.BodyHandlers.discarding());
        if (response.statusCode() == 404) {
            throw new AppException(ErrorCode.DELIVERY_PROOF_PHOTO_REQUIRED);
        }
        if (response.statusCode() != 200
                || !response.headers().firstValue("Content-Type").orElse("").startsWith("image/")) {
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        }
    }

    public String uploadDeliverySignature(MultipartFile signature, String attemptPath) {
        requireStorage();
        if (signature == null || signature.isEmpty() || signature.getSize() > MAX_SIGNATURE_BYTES
                || !"image/png".equalsIgnoreCase(signature.getContentType())) {
            throw new AppException(ErrorCode.DELIVERY_PROOF_SIGNATURE_INVALID);
        }
        byte[] png;
        try {
            png = signature.getBytes();
            validateSignaturePng(png);
        } catch (IOException e) {
            throw new AppException(ErrorCode.DELIVERY_PROOF_SIGNATURE_INVALID);
        }

        // A retry of the same attempt and PNG writes to the same authenticated asset.
        String publicId = "swiftroute/delivery-signatures/" + attemptPath + "/" + sha256(png);
        try {
            Map<?, ?> result = cloudinary.uploader().upload(png, ObjectUtils.asMap(
                    "public_id", publicId,
                    "resource_type", "image",
                    "type", "authenticated",
                    "overwrite", true));
            if (!publicId.equals(result.get("public_id"))
                    || !"png".equals(result.get("format"))
                    || !"authenticated".equals(result.get("type"))) {
                throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
            }
            return publicId;
        } catch (IOException e) {
            log.warn("Could not upload the delivery signature");
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        }
    }

    public byte[] readDeliverySignature(String publicId) {
        requireStorage();
        String url = cloudinary.url().secure(true).type("authenticated").signed(true).format("png").generate(publicId);
        var response = fetch(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(8)).build(),
                HttpResponse.BodyHandlers.ofByteArray());
        if (response.statusCode() != 200
                || !response.headers().firstValue("Content-Type").orElse("").startsWith("image/png")
                || response.body().length > MAX_SIGNATURE_BYTES) {
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        }
        return response.body();
    }

    private void requireStorage() {
        if (cloudinary == null) {
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        }
    }

    private <T> HttpResponse<T> fetch(HttpRequest request, HttpResponse.BodyHandler<T> handler) {
        try {
            return mediaClient.send(request, handler);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        } catch (IOException e) {
            throw new AppException(ErrorCode.EVIDENCE_STORAGE_UNAVAILABLE);
        }
    }

    private static void validateSignaturePng(byte[] bytes) throws IOException {
        var reader = ImageIO.getImageReadersByFormatName("png").next();
        try (var input = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            reader.setInput(input);
            if (reader.getWidth(0) > 2048 || reader.getHeight(0) > 2048) {
                throw new AppException(ErrorCode.DELIVERY_PROOF_SIGNATURE_INVALID);
            }
            var image = reader.read(0);
            int background = image.getRGB(0, 0);
            for (int y = 0; y < image.getHeight(); y++) {
                for (int x = 0; x < image.getWidth(); x++) {
                    if (image.getRGB(x, y) != background && (image.getRGB(x, y) >>> 24) != 0) {
                        return;
                    }
                }
            }
            throw new AppException(ErrorCode.DELIVERY_PROOF_SIGNATURE_INVALID);
        } finally {
            reader.dispose();
        }
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}

import 'dart:typed_data';

class DeliveryConfirmationEvidence {
  const DeliveryConfirmationEvidence({
    this.actualRecipientName,
    this.latitude,
    this.longitude,
    this.signaturePng,
  });

  final String? actualRecipientName;
  final double? latitude;
  final double? longitude;
  final Uint8List? signaturePng;

  Map<String, dynamic> toJson() => {
    if (actualRecipientName != null)
      'actual_recipient_name': actualRecipientName,
    if (latitude != null) 'latitude': latitude,
    if (longitude != null) 'longitude': longitude,
  };
}

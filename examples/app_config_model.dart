import 'dart:convert';

import '../../../../core/utils/data_converter.dart';
import '../../domain/entities/app_config_entity.dart';

class AppConfigModel {
  final bool isActive;
  final bool checkRoot;
  final String emergencyMessage;
  final String signUpTutorialUrl;
  final bool isLocationActive;
  final int locationTimeOut;
  final String newVersionUrl;
  final bool enabledDirectDownload;

  const AppConfigModel({
    required this.isActive,
    required this.checkRoot,
    required this.emergencyMessage,
    required this.signUpTutorialUrl,
    required this.isLocationActive,
    required this.locationTimeOut,
    required this.newVersionUrl,
    required this.enabledDirectDownload,
  });

  factory AppConfigModel.fromJson({required String response}) {
    final Map<String, dynamic> json = dataData(data: jsonDecode(response));

    return AppConfigModel(
      isActive: json['isActive'] as bool,
      checkRoot: json['checkRoot'] as bool,
      emergencyMessage: json['emergencyMessage'] as String,
      signUpTutorialUrl: json['signUpTutorialUrl'] as String,
      isLocationActive: json['isLocationActive'] as bool,
      locationTimeOut: (json['locationTimeOut'] as num).toInt(),
      newVersionUrl: json['newVersionUrl'] as String,
      enabledDirectDownload: json['enabledDirectDownload'] as bool,
    );
  }

  AppConfigEntity toEntity() {
    return AppConfigEntity(
      isActive: isActive,
      checkRoot: checkRoot,
      emergencyMessage: emergencyMessage,
      signUpTutorialUrl: signUpTutorialUrl,
      isLocationActive: isLocationActive,
      locationTimeOut: locationTimeOut,
      newVersionUrl: newVersionUrl,
      enabledDirectDownload: enabledDirectDownload,
    );
  }
}

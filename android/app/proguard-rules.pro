# R8 규칙. Capacitor와 media3는 자기 규칙을 라이브러리에 넣어 두므로 여기에는 적지 않는다.

# 오류 기록에서 줄 번호를 알아볼 수 있게 남긴다(mapping.txt로 원래 이름을 찾는다).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# jaudiotagger(태그 쓰기)는 ID3 프레임 클래스를 이름으로 찾아 만든다(Class.forName("...FrameBody" + id)).
# 복사할 때도 생성자를 이름으로 찾으므로 프레임과 그 안의 데이터 형식은 그대로 둔다.
-keep class org.jaudiotagger.tag.id3.framebody.** { *; }
-keep class org.jaudiotagger.tag.datatype.** { *; }
-keepclassmembers class org.jaudiotagger.tag.id3.** { public <init>(...); }

# Android에 없는 PC용 자바 그림 클래스. 앱은 앨범아트를 직접 넣으므로 쓰지 않는다.
-dontwarn java.awt.**
-dontwarn javax.imageio.**
-dontwarn javax.swing.**

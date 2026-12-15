from django.urls import path
from events import views

urlpatterns = [path("", views.home), path("rsvp/", views.rsvp)]

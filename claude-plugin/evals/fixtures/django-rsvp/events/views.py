from django.http import HttpResponse
from .models import Rsvp


def home(request):
    return HttpResponse("Board retreat, 14-15 March. <a href='/rsvp/'>RSVP</a>")


def rsvp(request):
    if request.method == "POST":
        Rsvp.objects.create(
            name=request.POST["name"],
            email=request.POST["email"],
            attending=request.POST.get("attending") == "yes",
            guests=int(request.POST.get("guests", 0)),
        )
        return HttpResponse("Thanks!")
    return HttpResponse("<form method='post'>...</form>")
